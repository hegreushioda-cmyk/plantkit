"""Bounded local reads and public HTTPS structure downloads. No script loading."""

import gzip
import io
import json
import re
import math
import zipfile
from pathlib import PurePosixPath
from urllib.request import build_opener, HTTPSHandler
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from assistant_api import NoRedirect

CAP = 120 * 1024 * 1024
COORD = (".pdb", ".cif", ".mmcif", ".mol", ".mol2", ".sdf")
MAPS = (".mrc", ".map", ".ccp4")
SUFFIXES = (
    MAPS
    + tuple(x + ".gz" for x in MAPS)
    + COORD
    + (".pdb.gz", ".mmcif.gz", ".cif.gz", ".pse", ".pml", ".zip")
)
PDB = re.compile(r"[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8}")
ACC = re.compile(r"[OPQ]\d[A-Z0-9]{3}\d|[A-NR-Z]\d(?:[A-Z][A-Z0-9]{2}\d){1,2}")
SPECIES = [
    ("33090", "绿色植物 (全部植物)"),
    ("3702", "拟南芥 Arabidopsis thaliana"),
    ("4530", "水稻 Oryza sativa"),
    ("3847", "大豆 Glycine max"),
    ("3880", "蒺藜苜蓿 Medicago truncatula"),
    ("34305", "百脉根 Lotus japonicus"),
    ("4577", "玉米 Zea mays"),
    ("4565", "小麦 Triticum aestivum"),
    ("4100", "本氏烟 Nicotiana benthamiana"),
    ("4081", "番茄 Solanum lycopersicum"),
    ("", "全部物种 (不限界门)"),
]


def parse_direct_target(text):
    """Return (source, canonical ID). Never forward a pasted URL to get()."""
    code = text.strip()
    source = None
    if "://" in code:
        try:
            url = urlsplit(code)
        except ValueError:
            return None
        if url.scheme != "https":
            return None
        parts = url.path.strip("/").split("/")
        if len(parts) < 2:
            return None
        site, page, code = url.netloc.lower(), parts[0], parts[1]
        if site in ("www.rcsb.org", "rcsb.org") and page in ("structure", "3d-view"):
            source = "pdb"
        elif site == "files.rcsb.org" and page == "download":
            source = "pdb"
            code = re.sub(
                r"(?i)(?:-assembly\d+)?\.(?:pdb\d*|cif|mmcif)(?:\.gz)?$", "", code
            )
        elif site == "alphafold.ebi.ac.uk" and page == "entry":
            source = "alphafold"
        elif site in ("www.uniprot.org", "uniprot.org") and page == "uniprotkb":
            source = "uniprot"
        else:
            return None
    code = code.upper()
    if source in (None, "pdb") and PDB.fullmatch(code):
        return "pdb", re.sub(r"^PDB_0000(?=[1-9])", "", code)
    if (
        source in (None, "alphafold")
        and code.startswith("AF-")
        and code.endswith("-F1")
    ):
        source, code = "alphafold", code[3:-3]
    if source != "pdb" and ACC.fullmatch(code):
        return source or "uniprot", code
    return None


def search_command(text):
    match = re.fullmatch(
        r"(?:请|帮我|请帮我)?(?:搜(?:索)?|查找|查询|在线获取)\s*(?:基因|蛋白)?\s*"
        r"(.+?)(?:\s*的?(?:三维)?结构)?[。？！]?",
        text.strip(),
    )
    if not match:
        return None
    term = match[1].strip()
    taxon = "33090"
    for key, name in SPECIES:
        species = name.split()[0]
        if term.startswith(species):
            term = term[len(species) :].strip()
            taxon = key
            break
    term = re.sub(r"^(?:的)?(?:基因|蛋白)\s*", "", term)
    if term and (
        parse_direct_target(term) or re.fullmatch(r"[\w .-]+", term, re.ASCII)
    ):
        return term, taxon
    return None


def _gene_hit(row):
    genes, loci = [], []
    for gene in row.get("genes", []):
        for name in [gene.get("geneName", {}), *gene.get("synonyms", [])]:
            if name.get("value"):
                genes.append(name["value"])
        for name in gene.get("orderedLocusNames", []):
            value = name["value"]
            loci.append(
                value.upper() if re.fullmatch(r"(?i)at[1-5cm]g\d+", value) else value
            )
    description = row.get("proteinDescription", {})
    names = [
        description.get("recommendedName", {}),
        *description.get("submissionNames", []),
        *description.get("alternativeNames", []),
    ]
    protein = next(
        (n["fullName"]["value"] for n in names if n.get("fullName", {}).get("value")),
        "",
    )
    function = " ".join(
        t["value"]
        for c in row.get("comments", [])
        if c.get("commentType") == "FUNCTION"
        for t in c.get("texts", [])
        if t.get("value")
    )
    pdbs = []
    for ref in row.get("uniProtKBCrossReferences", []):
        if ref.get("database") != "PDB" or not PDB.fullmatch(ref.get("id", "")):
            continue
        props = {p["key"]: p["value"] for p in ref.get("properties", [])}
        resolution = props.get("Resolution", "")
        number = re.search(r"\d+(?:\.\d+)?", resolution)
        pdbs.append(
            dict(
                id=ref["id"],
                method=props.get("Method", ""),
                resolution=resolution,
                resolution_value=float(number[0]) if number else None,
                chains=props.get("Chains", ""),
            )
        )
    pdbs.sort(key=lambda p: (p["resolution_value"] or math.inf, p["id"]))
    return dict(
        accession=row["primaryAccession"],
        entry_id=row.get("uniProtkbId", ""),
        reviewed="Swiss-Prot" in row.get("entryType", ""),
        length=row.get("sequence", {}).get("length"),
        protein_name=protein,
        genes=genes,
        loci=loci,
        organism=row.get("organism", {}).get("scientificName", ""),
        function_summary=function,
        pdbs=pdbs,
        alphafold=any(
            ref.get("database") == "AlphaFoldDB"
            for ref in row.get("uniProtKBCrossReferences", [])
        ),
    )


def search_genes(query, taxon="33090", size=12, progress=None, stop=None):
    direct = parse_direct_target(query)
    if direct and direct[0] == "uniprot":
        term = direct[1]
        expression = "accession:" + term
    else:
        if "://" in query:
            raise ValueError("请粘贴 RCSB、AlphaFold DB 或 UniProt 的 HTTPS 结构链接。")
        term = re.sub(r"[^a-zA-Z0-9_.-]+", " ", query).strip()
        if not re.search("[a-zA-Z0-9]", term) or len(term) > 160:
            raise ValueError("请输入基因名、位点号或英文蛋白名称（最多 160 字符）。")
        expression = f'((gene:"{term}") OR (protein_name:"{term}"))'
    if taxon:
        if not re.fullmatch("[0-9]+", str(taxon)):
            raise ValueError("物种编号无效。")
        expression += f" AND taxonomy_id:{taxon}"
    params = urlencode(
        dict(
            query=expression,
            format="json",
            size=max(1, min(int(size), 50)),
            fields="accession,id,reviewed,length,protein_name,gene_names,organism_name,cc_function,xref_pdb,xref_alphafolddb",
        )
    )
    rows = json.loads(
        get(
            "https://rest.uniprot.org/uniprotkb/search?" + params,
            8 << 20,
            progress,
            stop,
        )
    )
    hits = [_gene_hit(r) for r in rows["results"]]

    def rank(hit):
        exact = any(term.casefold() == v.casefold() for v in hit["genes"] + hit["loci"])
        return (
            exact and hit["reviewed"],
            exact,
            bool(hit["pdbs"]),
            hit["reviewed"],
            len(hit["pdbs"]),
        )

    return sorted(hits, key=rank, reverse=True)


def fetch_pdb_titles(pdb_ids, progress=None, stop=None):
    titles = {}
    for code in list(dict.fromkeys(pdb_ids))[:8]:
        if not PDB.fullmatch(code):
            continue
        try:
            data = get(
                "https://data.rcsb.org/rest/v1/core/entry/" + code,
                2**21,
                progress,
                stop,
            )
            titles[code] = json.loads(data)["struct"]["title"][:500]
        except InterruptedError:
            raise
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return titles


def check_stop(stop):
    if stop is not None and stop.is_set():
        raise InterruptedError("已取消下载。")


def bounded(stream, limit=CAP, progress=None, stop=None):
    check_stop(stop)
    try:
        headers = getattr(stream, "headers", None) or {}
        total = max(0, int(headers.get("Content-Length", 0)))
    except (TypeError, ValueError):
        total = 0
    if total > limit:
        raise ValueError(f"文件超出 {limit // 1024 // 1024} MB 限制。")
    data = io.BytesIO()
    while data.tell() <= limit:
        check_stop(stop)
        chunk = stream.read(min(64 * 1024, limit + 1 - data.tell()))
        check_stop(stop)
        if not chunk:
            break
        data.write(chunk)
        if progress and data.tell() <= limit:
            progress(data.tell(), total, "正在下载")
    if not data.tell() or data.tell() > limit:
        raise ValueError(f"文件为空或超出 {limit // 1024 // 1024} MB 限制。")
    if total and data.tell() != total:
        raise ValueError("下载不完整，请重试。")
    return data.getvalue()


def unpack(data, stop=None):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:
        return bounded(f, stop=stop)


def read_local(path, metadata=None):
    if metadata is not None:
        metadata.clear()
    ext = next((x for x in SUFFIXES if path.name.lower().endswith(x)), None)
    if not ext:
        raise ValueError("不支持的文件格式。")
    with path.open("rb") as stream:
        data = bounded(stream, 2 * 1024 * 1024 if ext == ".pml" else CAP)
    if ext == ".zip":
        return read_prediction_zip(data, metadata)
    if ext.endswith(".gz"):
        data, ext = unpack(data), ext[:-3]
    return data, (".cif" if ext == ".mmcif" else ext)


def read_prediction_zip(data, metadata=None):
    """Inspect in memory. Never extract paths or execute scripts from the archive."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            files = bundle.infolist()
            if len(files) > 4096 or sum(f.file_size for f in files) > CAP:
                raise ValueError("预测压缩包超过 4096 项或解压总量超过 120 MB。")
            entries = {
                f: PurePosixPath(f.filename).name.lower()
                for f in files
                if not f.is_dir() and "__MACOSX" not in f.filename
            }
            models = [
                f
                for f, name in entries.items()
                if name.endswith((".cif", ".mmcif", ".pdb"))
            ]
            if not models:
                raise ValueError(
                    "压缩包内未找到预测结构，请检查是否包含 CIF 或 PDB 模型。"
                )

            def rank(file):
                name = entries[file]
                match = re.search(r"rank(?:ed)?_(\d+)", name) or re.search(
                    r"model_(\d+)", name
                )
                return (int(match[1]) if match else math.inf, "unrelaxed" in name, name)

            model = min(models, key=rank)
            ext = ".pdb" if entries[model].endswith(".pdb") else ".cif"
            with bundle.open(model) as stream:
                coords = bounded(stream)
            if metadata is None:
                return coords, ext
            metadata["model"] = entries[model]
            directory = PurePosixPath(model.filename).parent
            candidates = [
                f
                for f, n in entries.items()
                if n.endswith(".json") and PurePosixPath(f.filename).parent == directory
            ]
            summary = [
                f
                for f in candidates
                if entries[f].endswith("summary_confidences_0.json")
            ]
            matrices = [
                f
                for f in candidates
                if entries[f].endswith("full_data_0.json")
                or "pae" in entries[f]
                or "predicted_aligned_error" in entries[f]
                or "scores_rank_001" in entries[f]
            ]
            matrices.sort(
                key=lambda f: (not entries[f].endswith("full_data_0.json"), rank(f))
            )
            for file in summary[:1] + matrices:
                if "pae" in metadata:
                    break
                try:
                    with bundle.open(file) as stream:
                        doc = json.loads(
                            bounded(stream, 1 << 20 if file in summary else CAP)
                        )
                    if file in summary:
                        metadata["scores"] = {
                            key: doc[key]
                            for key in ("iptm", "ptm", "ranking_score")
                            if type(doc.get(key)) in (float, int)
                            and math.isfinite(doc[key])
                        }
                    else:
                        metadata["pae"] = pae_matrix(doc)
                        if isinstance(doc, dict):
                            chains, ids = (
                                doc.get("token_chain_ids", []),
                                doc.get("token_res_ids", []),
                            )
                            if len(chains) == len(ids) == len(metadata["pae"]):
                                metadata["tokens"] = list(
                                    zip(map(str, chains), map(str, ids))
                                )
                except (
                    ValueError,
                    KeyError,
                    IndexError,
                    TypeError,
                    AttributeError,
                    OverflowError,
                ):
                    metadata.setdefault("warnings", []).append(
                        entries[file] + " 数据无效"
                    )
            return coords, ext
    except zipfile.BadZipFile as exc:
        raise ValueError("无法读取预测 ZIP，请检查文件是否完整。") from exc


def get(url, limit=CAP, progress=None, stop=None):
    u = urlsplit(url)
    if u.scheme != "https" or u.netloc not in (
        "files.rcsb.org",
        "data.rcsb.org",
        "alphafold.ebi.ac.uk",
        "rest.uniprot.org",
    ):
        raise ValueError("不支持的结构来源。")
    check_stop(stop)
    report = None
    if progress:
        if u.netloc == "rest.uniprot.org":
            stage = "正在检索 UniProt"
        elif u.netloc == "data.rcsb.org":
            stage = "正在查询 PDB 标题"
        elif u.netloc == "files.rcsb.org":
            stage = "正在下载 " + PurePosixPath(u.path).name.split(".")[0].split("-")[0]
        elif u.path.startswith("/api/"):
            stage = "正在查询 AlphaFold DB"
        else:
            stage = (
                "正在下载 PAE"
                if u.path.endswith(".json")
                else "正在下载 AlphaFold 模型"
            )
        progress(0, 0, stage)

        def report(received, total, _):
            progress(received, total, stage)

    check_stop(stop)
    with build_opener(NoRedirect(), HTTPSHandler()).open(url, timeout=20) as f:
        return bounded(f, limit, report, stop)


def fetch(code, progress=None, stop=None):
    target = parse_direct_target(code)
    if not target:
        raise ValueError("请填写 PDB 编号或 UniProt 登录号，如 8WEB 或 Q94F62。")
    source, code = target
    if source == "pdb":
        key = code.lower() if code.startswith("PDB_") else code
        base = "https://files.rcsb.org/download/" + key
        try:
            data = get(base + "-assembly1.cif.gz", progress=progress, stop=stop)
            kind = "RCSB · 组装体 1"
        except HTTPError:
            data = get(base + ".cif.gz", progress=progress, stop=stop)
            kind = "RCSB · 非对称单元"
        name = fetch_pdb_titles([code], progress, stop).get(code)
        title = code + (" · " + name[:160] if name else "")
        return unpack(data, stop), title, kind
    acc = code
    item = prediction(acc, progress, stop)
    return (
        get(item["cifUrl"], progress=progress, stop=stop),
        acc + " · " + item.get("uniprotDescription", "")[:160],
        "AlphaFold",
    )


def prediction(acc, progress=None, stop=None):
    if not ACC.fullmatch(acc):
        raise ValueError("请填写 UniProt 登录号，如 Q94F62。")
    items = json.loads(
        get("https://alphafold.ebi.ac.uk/api/prediction/" + acc, 2**21, progress, stop)
    )
    item = next(
        (
            x
            for x in items
            if x.get("cifUrl")
            and x.get("entryId", "AF-" + acc + "-F1") == "AF-" + acc + "-F1"
        ),
        None,
    )
    if not item:
        raise ValueError("没有找到 AlphaFold 模型。")
    return item


def fetch_pae(acc, progress=None, stop=None):
    url = prediction(acc, progress, stop).get("paeDocUrl", "")
    if not url or urlsplit(url).netloc != "alphafold.ebi.ac.uk":
        raise ValueError("此模型未提供可信的 PAE 数据。")
    return pae_matrix(json.loads(get(url, 20 * 1024 * 1024, progress, stop)))


def pae_matrix(doc):
    import numpy as np

    if isinstance(doc, list) and doc and isinstance(doc[0], dict):
        doc = doc[0]
    rows = (
        doc.get("pae", doc.get("predicted_aligned_error", []))
        if isinstance(doc, dict)
        else doc
    )
    if not 1 <= len(rows) <= 3000 or any(len(r) != len(rows) for r in rows):
        raise ValueError("PAE 必须是 1 至 3000 阶方阵。")
    matrix = np.asarray(rows, dtype=np.float32)
    # AlphaFold DB v6 declares a 31.75 Å cap and rounds individual cells to integers.
    if isinstance(doc, dict) and doc.get("max_predicted_aligned_error") == 31.75:
        matrix[matrix == 32] = 31.75
    if (
        matrix.ndim != 2
        or not np.isfinite(matrix).all()
        or matrix.min() < 0
        or matrix.max() > 31.75
    ):
        raise ValueError("PAE 误差应在 0 至 31.75 Å 范围内。")
    return matrix
