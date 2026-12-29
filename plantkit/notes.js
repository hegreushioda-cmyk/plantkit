// Read the two input sheets only. Keep imported records in the current dialog.
window.openNotes = function (container) {
  const panel = document.createElement("div");
  panel.className = "notes-panel";
  panel.innerHTML = `
    <style>
      .notes-panel { color:#253d33; font:inherit; font-size:15px; line-height:1.65; overflow-wrap:anywhere; }
      .notes-panel [hidden] { display:none !important; }
      .notes-panel .note-row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; }
      .notes-panel .note-row>span:first-child { flex:1; min-width:140px; }
      .notes-panel .note-sub { color:#596f65; font-size:14px; }
      .notes-panel .note-alert { color:#95531d; font-size:14px; margin-top:8px; }
      .notes-panel .note-head { background:#f3f8f4; border-radius:12px; padding:16px; }
      .notes-panel .note-head strong { font-size:16px; display:block; margin-bottom:3px; }
      .notes-panel button, .notes-panel input[type=search] { border:1px solid #dfe6df; font:inherit; font-size:14px;
        border-radius:8px; background:#fff; color:#176448; margin:0; padding:7px 12px; min-height:38px; }
      .notes-panel button { flex-shrink:0; font-weight:500; cursor:pointer; }
      .notes-panel button:is(:hover,[aria-pressed=true]) { border-color:#176448; background:#eef7ef; }
      .notes-panel .note-upload { background:#176448; color:white; border-color:#176448; }
      .notes-panel .note-upload:hover { background:#11523a; }
      .notes-panel input[type=search] { width:100%; color:#253d33; font-size:16px; margin:12px 0 0; }
      .notes-panel :is(button,input,summary):focus-visible { outline:2px solid #176448; outline-offset:2px; }
      .notes-panel .note-bar { margin-top:16px; gap:6px; }
      .notes-panel .note-list { max-height:23rem; overflow:auto; margin-top:10px; }
      .notes-panel details, .notes-panel .note-record { border-top:1px solid #dfe6df; padding:12px 0; }
      .notes-panel summary { cursor:pointer; padding:3px 4px; color:#176448; }
      .notes-panel summary:focus-visible { outline-offset:-2px; }
      .notes-panel .note-meta { padding:4px 4px 12px 18px; }
      .notes-panel .note-record { white-space:pre-wrap; }
      .notes-panel .note-record p { margin:5px 0; font-size:15px; }
      .notes-panel .note-record p:last-child { color:#176448; }
      .notes-panel .note-record button { padding:3px 10px; min-height:32px; }
      .notes-panel .note-empty { padding:18px 0 8px; color:#596f65; }
      .notes-panel .note-fallback { width:100%; height:110px; margin-top:8px; font:inherit; }
    </style>
    <div class="note-head note-row">
      <span>
        <strong>打开植物基因与蛋白研究笔记</strong>
        <span class="note-sub">选择按模板填写的 .xlsx 文件（最多 12 MB）。文件只在本机读取，不会上传。</span>
      </span>
      <button class="note-upload" type="button">选择文件</button>
      <input hidden type="file" accept=".xlsx" aria-label="选择研究笔记">
    </div>
    <div class="note-alert" role="alert"></div>
    <div class="note-sub" role="status"></div>
    <textarea class="note-fallback" hidden readonly aria-label="请手动复制"></textarea>
    <section hidden>
      <div class="note-row note-bar" role="group" aria-label="笔记视图">
        <button type="button" aria-pressed="true">文献证据</button>
        <button type="button" aria-pressed="false">组会提纲</button>
        <button type="button" hidden>复制提纲</button>
      </div>
      <input type="search" autocomplete="off" aria-label="检索研究对象" placeholder="搜索物种、基因、蛋白、别名或 ID">
      <div class="note-list"></div>
    </section>
    <div class="note-empty note-intro">从「研究对象」和「文献证据」中检索别名、核对出处，或按「组会顺序」复制提纲。</div>`;
  container.replaceChildren(panel);

  const $ = selector => panel.querySelector(selector);
  const input = $('input[type=file]'), upload = $(".note-upload"), search = $('input[type=search]');
  const list = $(".note-list"), alert = $(".note-alert"), status = $('[role=status]');
  const [sources, outline, copyOutline] = panel.querySelectorAll(".note-bar button");
  const fallback = $(".note-fallback");
  let notebook, meeting = false;

  // Standard, non-encrypted Excel ZIPs. Check actual inflated bytes as well as directory sizes.
  const MB = 1024 * 1024;
  class NoteError extends Error {}
  function check(valid, message = "无法读取文件，请选择未加密且完整的 .xlsx 工作簿。") {
    if (!valid) throw new NoteError(message);
  }
  async function openArchive(file) {
    check(/\.xlsx$/i.test(file.name), "请选择 .xlsx 格式的研究笔记。");
    check(file.size <= 12 * MB, "文件超过 12 MB，请删除不必要的图片或附件后重试。");
    const bytes = new DataView(await file.arrayBuffer());
    const short = i => bytes.getUint16(i, true), long = i => bytes.getUint32(i, true);
    const decoder = new TextDecoder("utf-8", { fatal:true });
    let end = bytes.byteLength - 22;
    while (end >= Math.max(0, bytes.byteLength - 65557) && long(end) !== 0x06054b50) end--;
    check(end >= 0 && long(end) === 0x06054b50);
    const entries = new Map(), count = short(end + 10);
    check(count <= 2048);
    let offset = long(end + 16);
    for (let i = 0; i < count; i++) {
      check(long(offset) === 0x02014b50 && !(short(offset + 8) & 1));
      const size = short(offset + 28);
      const name = decoder.decode(new Uint8Array(bytes.buffer, offset + 46, size));
      check(!entries.has(name));
      entries.set(name, offset);
      offset += 46 + size + short(offset + 30) + short(offset + 32);
    }
    let budget = 24 * MB;
    return async function readXML(path, optional = false) {
      const pos = entries.get(path);
      if (pos === undefined && optional) return null;
      check(pos !== undefined);
      const method = short(pos + 10), length = long(pos + 20), size = long(pos + 24);
      const local = long(pos + 42);
      check(long(local) === 0x04034b50 && (method === 8 || method === 0));
      check(size <= Math.min(budget, 12 * MB), "解压后的数据过大，请拆分工作簿后重试。");
      budget -= size;
      const start = local + 30 + short(local + 26) + short(local + 28);
      check(start + length <= end);
      let stream = file.slice(start, start + length).stream();
      if (method === 8) {
        check(window.DecompressionStream, "当前浏览器不支持解压，请使用新版 Chrome、Edge 或 Safari。");
        stream = stream.pipeThrough(new DecompressionStream("deflate-raw"));
      }
      const reader = stream.getReader(), data = new Uint8Array(size);
      let cursor = 0;
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (cursor + value.length > size) {
          await reader.cancel();
          check(false);
        }
        data.set(value, cursor);
        cursor += value.length;
      }
      check(cursor === size);
      const text = decoder.decode(data);
      check(!/<!DOCTYPE|<!ENTITY/i.test(text));
      const xml = new DOMParser().parseFromString(text, "application/xml");
      check(!xml.getElementsByTagNameNS("*", "parsererror").length);
      return xml;
    };
  }

  async function readNotes(file) {
    const read = await openArchive(file);
    const tags = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));
    const book = await read("xl/workbook.xml");
    const relationships = tags(await read("xl/_rels/workbook.xml.rels"), "Relationship");
    const richText = node => tags(node, "t").filter(t => t.parentNode.localName !== "rPh")
      .map(t => t.textContent).join("");
    const shared = await read("xl/sharedStrings.xml", true);
    const strings = shared ? tags(shared, "si").map(richText) : [];
    const mismatch = "请使用配套模板，保留「研究对象」「文献证据」工作表和第 4 行表头。";
    let characters = 0;
    async function table(name, headings) {
      const sheet = tags(book, "sheet").find(sheet => sheet.getAttribute("name") === name);
      check(sheet, mismatch);
      const id = [...sheet.attributes].find(attr => attr.localName === "id")?.value;
      const relation = relationships.find(rel => rel.getAttribute("Id") === id);
      const target = relation?.getAttribute("Target")?.replace(/^\/xl\//, "");
      check(/^worksheets\/[\w.-]+\.xml$/.test(target), mismatch);
      const rows = tags(await read("xl/" + target), "row");
      check(rows.length <= 10000, "工作表行数过多，请按模板拆分后重试。");
      let header = false;
      const data = [];
      for (const row of rows) {
        const number = Number(row.getAttribute("r"));
        if (number < 4) continue;
        const values = {};
        for (const cell of tags(row, "c")) {
          const col = /^([A-H])\d+$/.exec(cell.getAttribute("r"))?.[1];
          if (!col || !Object.hasOwn(headings, col)) continue;
          const type = cell.getAttribute("t");
          const raw = tags(cell, "v")[0]?.textContent || "";
          const value = type === "s" && raw ? strings[Number(raw)] : type === "inlineStr" ? richText(cell) : raw;
          check(typeof value === "string" && value.length <= 32767 && (characters += value.length) <= 5e6,
            "笔记内容过长或文本格式异常，请检查工作簿。");
          values[col] = value.trim();
        }
        if (number === 4) {
          header = Object.entries(headings).every(([col, title]) => values[col]?.replace(/\s/g, "") === title);
        } else if (Object.values(values).some(Boolean)) {
          data.push({ ...values, number });
        }
      }
      check(header, mismatch);
      return data;
    }
    const objects = await table("研究对象", {A:"对象编号", B:"物种", C:"基因名称", D:"基因ID", E:"蛋白名称", F:"蛋白ID", G:"其他别名", H:"数据库或链接"});
    const records = await table("文献证据", {A:"对象编号", C:"作者结论", D:"文献出处或DOI", E:"图号或页码", F:"我的解读与问题", G:"组会顺序"});
    const byId = new Map(), slots = new Map(), issues = new Set();
    for (const obj of objects) {
      const key = obj.A?.toLowerCase();
      if (!key || byId.has(key)) issues.add("请检查缺失或重复的对象编号。");
      byId.set(key, key && !byId.has(key) ? obj : null);
      obj.title = [obj.B, obj.C || obj.D || obj.E || obj.F, obj.A].filter(Boolean).join(" · ") || "缺少对象编号";
      obj.search = [obj.A, obj.B, obj.C, obj.D, obj.E, obj.F, obj.G].join(" ").toLowerCase();
      obj.records = [];
    }
    for (const record of records) {
      let obj = byId.get(record.A?.toLowerCase());
      if (!obj) {
        issues.add("无法匹配的文献单独列出，请核对编号。");
        obj = { title:"待核对 · " + (record.A || "缺少编号"), search:record.A?.toLowerCase() || "", records:[] };
        objects.push(obj);
      }
      obj.records.push(record);
      record.title = obj.title;
      if (!record.G) continue;
      const order = Number(record.G);
      if (!Number.isInteger(order) || order < 1 || order > 6) {
        issues.add("组会顺序仅接受 1 到 6 的整数。");
      } else if (slots.has(order)) {
        issues.add("重复的组会序号已跳过，请在原表中调整。");
        slots.set(order, null);
      } else {
        slots.set(order, record);
      }
    }
    objects.sort((a,b) => (a.B || "").localeCompare(b.B || "", "zh-CN"));
    const agenda = [...slots.keys()].sort().map(key => slots.get(key)).filter(Boolean);
    return { objects, records, agenda, warning:[...issues].join(" ") };
  }

  function add(parent, tag, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function describe(record) {
    return [record.C || "未填写作者结论",
      [record.D || "未填写文献出处", record.E].filter(Boolean).join(" · "),
      record.F ? "我的解读与问题　" + record.F : ""].filter(Boolean);
  }
  function asText(record) {
    return [(meeting ? record.G + ". " : "") + record.title, ...describe(record)].join("\n");
  }
  async function copy(text) {
    fallback.hidden = true;
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = "已复制到剪贴板。";
    } catch {
      status.textContent = "浏览器未允许自动复制，请手动复制选中的内容。";
      fallback.value = text;
      fallback.hidden = false;
      fallback.select();
    }
  }
  function showRecord(parent, record) {
    const card = add(parent, "div", "", "note-record");
    const row = add(card, "div", "", "note-row");
    add(row, "span", meeting ? record.G + ". " + record.title : "文献证据 · 第 " + record.number + " 行", "note-sub");
    const button = add(row, "button", "复制");
    button.type = "button";
    button.onclick = () => copy(asText(record));
    const [claim, source, interpretation] = describe(record);
    add(card, "p", claim);
    add(card, "div", source, "note-sub");
    if (interpretation) add(card, "p", interpretation);
  }
  function render() {
    list.replaceChildren();
    list.scrollTop = 0;
    fallback.hidden = true;
    status.textContent = "";
    search.hidden = meeting;
    sources.setAttribute("aria-pressed", String(!meeting));
    outline.setAttribute("aria-pressed", String(meeting));
    copyOutline.hidden = !meeting || !notebook.agenda.length;
    if (meeting) {
      if (!notebook.agenda.length) add(list, "div", "请在「文献证据」的「组会顺序」列填写 1 到 6，保存后重新选择文件。", "note-empty");
      notebook.agenda.forEach(record => showRecord(list, record));
      return;
    }
    const query = search.value.trim().toLowerCase();
    const matches = notebook.objects.filter(obj => obj.search.includes(query));
    if (!matches.length) add(list, "div", query ? "没有匹配的记录，请换一个名称或编号。" : "这份笔记还是空的。请从模板第 5 行开始填写，保存后重新选择文件。", "note-empty");
    for (const obj of matches) {
      const group = add(list, "details", "");
      add(group, "summary", obj.title + "　·　" + obj.records.length + " 条证据");
      function populate() {
        if (group.childElementCount > 1) return;
        const meta = [[obj.D,"基因 ID"], [obj.E,"蛋白"], [obj.F,"蛋白 ID"], [obj.G,"别名"], [obj.H,"数据库"], [obj.number,"研究对象行号"]]
          .filter(([v]) => v).map(([v, k]) => k + " " + v).join("　·　");
        if (meta) add(group, "div", meta, "note-meta note-sub");
        obj.records.forEach(record => showRecord(group, record));
      }
      group.ontoggle = () => { if (group.open) populate(); };
      if (matches.length <= 3) {
        group.open = true;
        populate();
      }
    }
  }
  upload.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    input.value = "";
    upload.disabled = true;
    status.textContent = "正在读取…";
    alert.textContent = "";
    try {
      notebook = await readNotes(file);
      $(".note-head strong").textContent = file.name;
      upload.textContent = "更换文件";
      $(".note-intro").hidden = true;
      $("section").hidden = false;
      sources.textContent = "文献证据 " + notebook.records.length;
      outline.textContent = "组会提纲 " + notebook.agenda.length;
      alert.textContent = notebook.warning;
      search.value = "";
      meeting = false;
      render();
    } catch (error) {
      status.textContent = "";
      alert.textContent = (error instanceof NoteError ? error.message : "无法读取，请检查文件或使用新版浏览器重试。")
        + (notebook ? " 当前仍显示上次读取的笔记。" : "");
    } finally {
      upload.disabled = false;
    }
  };
  sources.onclick = () => { meeting = false; render(); };
  outline.onclick = () => { meeting = true; render(); };
  search.oninput = render;
  copyOutline.onclick = () => copy(notebook.agenda.map(asText).join("\n\n"));
};
