"""Rebuild handbook.pdf from dist/handbook.html with Chrome, Playwright, Pillow and PyMuPDF."""
from io import BytesIO
from pathlib import Path

import pymupdf
from PIL import Image
from playwright.sync_api import sync_playwright


DIRECTORY = Path(__file__).resolve().parent
READER = DIRECTORY.parent / "dist" / "handbook.html"


def print_reader():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(locale="zh-CN", offline=True)
        page.goto(READER.as_uri())
        page.emulate_media(media="print")
        info = page.evaluate("""async () => {
            makeHandbookPages();
            await document.fonts.ready;
            const images = [...document.querySelectorAll('#printBook img')];
            await Promise.all(images.map(img => img.decode()));
            const rect = node => node.getBoundingClientRect();
            const sheets = [...document.querySelectorAll('#printBook .sheet')];
            for (const sheet of sheets) {
                const foot = rect(sheet.querySelector('.sheet-foot'));
                if (rect(sheet).bottom - foot.bottom < 38 || sheet.scrollWidth > sheet.clientWidth + 1)
                    throw Error('Page overflow: ' + sheet.id);
                for (const item of sheet.querySelectorAll('.sf-shot')) {
                    for (const el of item.querySelectorAll('img,figcaption')) {
                        if (rect(el).top < rect(item).top || rect(el).bottom > rect(item).bottom)
                            throw Error('Figure overflow: ' + sheet.id);
                    }
                }
            }
            return {
                pages: PlantManual.allPages.map(p => [p.no,p.ch.tool.name,p.title,p.page,p.index]),
                sheets: sheets.map(s => [s.id, s.querySelectorAll('img').length,
                    [...s.querySelectorAll('a')].map(a => a.getAttribute('href'))])
            };
        }""")
        data = page.pdf(prefer_css_page_size=True, print_background=True)
        browser.close()
        return data, info


def bookmarks(pages):
    entries = [[1, "封面", 1], [1, "目录", 2]]
    for number, tool, title, page, topic in pages:
        level = 2 if topic else 1
        entries.append([level, f"{number}　{tool} · {title}", page])
        entries.append([level + 1, "完整步骤与出处", page + 1])
    return entries


def validate(pdf, sheets):
    if len(pdf) != len(sheets):
        raise ValueError(f"Expected {len(sheets)} pages, got {len(pdf)}")
    numbers = {name: i for i, (name, _, _) in enumerate(sheets)}
    for page, (name, count, urls) in zip(pdf, sheets):
        text = page.get_text()
        if "??" in text or "\ufffd" in text:
            raise ValueError(f"Unreadable text on {name}")
        if len(page.get_image_info()) != count:
            raise ValueError(f"Missing or duplicated picture on {name}")
        links = page.get_links()
        targets = {link.get("page") for link in links}
        external = {link.get("uri") for link in links}
        for url in urls:
            if url.startswith("#"):
                valid = numbers[url[1:]] in targets
            else:
                valid = url in external
            if not valid:
                raise ValueError(f"Broken link on {name}: {url}")


def compress_photos(pdf):
    # Chrome inflates WebP into raw RGB in the PDF. Retain full resolution and
    # all chroma samples so fine coloured labels on screenshots stay legible.
    done = set()
    for page in pdf:
        for ref, mask, width, height, *_ in page.get_images():
            if ref in done or mask:
                continue
            done.add(ref)
            pixels = pymupdf.Pixmap(pdf, ref)
            if pixels.n != 3:
                continue
            image = Image.frombytes("RGB", (width, height), pixels.samples)
            buf = BytesIO()
            image.save(buf, "JPEG", quality=95, subsampling=0, optimize=True)
            if buf.tell() < 0.8 * len(pdf.xref_stream_raw(ref)):
                page.replace_image(ref, stream=buf.getvalue())


def main():
    data, info = print_reader()
    toc = bookmarks(info["pages"])
    with pymupdf.open(stream=data, filetype="pdf") as pdf:
        compress_photos(pdf)
        pdf.set_toc(toc, collapse=2)
        pdf.set_metadata({"title": "植研集 · 植物科研工具手册（图解版）", "author": "PlantKit"})
        output = pdf.tobytes(garbage=4, deflate=True, use_objstms=1)
    with pymupdf.open(stream=output, filetype="pdf") as result:
        validate(result, info["sheets"])
        if result.get_toc() != toc:
            raise ValueError("Bookmark verification failed")
        print(f"{len(result)} pages, {len(toc)} bookmarks, {len(output):,} bytes")
    (DIRECTORY / "handbook.pdf").write_bytes(output)


if __name__ == "__main__":
    main()
