"""Bounded local reads and public HTTPS structure downloads. No script loading."""

import gzip
import io
import json
import re
from urllib.request import build_opener, HTTPSHandler
from urllib.error import HTTPError
from urllib.parse import urlsplit
from assistant_api import NoRedirect

CAP = 120 * 1024 * 1024
COORD = (".pdb", ".cif", ".mmcif", ".mol", ".mol2", ".sdf")
SUFFIXES = COORD + (".pdb.gz", ".mmcif.gz", ".cif.gz", ".pse", ".pml")
PDB = re.compile(r"[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8}")
ACC = re.compile(r"[OPQ]\d[A-Z0-9]{3}\d|[A-NR-Z]\d(?:[A-Z][A-Z0-9]{2}\d){1,2}")


def bounded(stream, limit=CAP):
    data = stream.read(limit + 1)
    if not data or len(data) > limit:
        raise ValueError(f"文件为空或超出 {limit // 1024 // 1024} MB 限制。")
    return data


def unpack(data):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:
        return bounded(f)


def read_local(path):
    ext = next((x for x in SUFFIXES if path.name.lower().endswith(x)), None)
    if not ext:
        raise ValueError("不支持的文件格式。")
    with path.open("rb") as stream:
        data = bounded(stream, 2 * 1024 * 1024 if ext == ".pml" else CAP)
    if ext.endswith(".gz"):
        data, ext = unpack(data), ext[:-3]
    return data, (".cif" if ext == ".mmcif" else ext)


def get(url, limit=CAP):
    u = urlsplit(url)
    if u.scheme != "https" or u.netloc not in (
        "files.rcsb.org",
        "data.rcsb.org",
        "alphafold.ebi.ac.uk",
    ):
        raise ValueError("不支持的结构来源。")
    with build_opener(NoRedirect(), HTTPSHandler()).open(url, timeout=20) as f:
        return bounded(f, limit)


def fetch(code):
    code = code.strip().upper()
    if PDB.fullmatch(code):
        code = re.sub(r"^PDB_0000(?=[1-9])", "", code)
        key = code.lower() if code.startswith("PDB_") else code
        base = "https://files.rcsb.org/download/" + key
        try:
            data = get(base + "-assembly1.cif.gz")
            kind = "RCSB · 组装体 1"
        except HTTPError:
            data = get(base + ".cif.gz")
            kind = "RCSB · 非对称单元"
        title = code
        try:
            title += (
                " · "
                + json.loads(
                    get("https://data.rcsb.org/rest/v1/core/entry/" + key, 2**21)
                )["struct"]["title"][:160]
            )
        except (OSError, ValueError, KeyError, TypeError):
            pass
        return unpack(data), title, kind
    acc = code.removeprefix("AF-").removesuffix("-F1")
    if not ACC.fullmatch(acc) or code not in (acc, "AF-" + acc + "-F1"):
        raise ValueError("请填写 PDB 编号或 UniProt 登录号，如 8WEB 或 Q94F62。")
    items = json.loads(get("https://alphafold.ebi.ac.uk/api/prediction/" + acc, 2**21))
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
    return (
        get(item["cifUrl"]),
        acc + " · " + item.get("uniprotDescription", "")[:160],
        "AlphaFold",
    )
