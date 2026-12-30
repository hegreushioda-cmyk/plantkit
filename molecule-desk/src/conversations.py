"""Local, display-only transcripts. Never persist request payloads or scene data."""

import json
import tempfile
import time
import uuid
from pathlib import Path

import assistant_api


def path():
    return assistant_api.settings_path().with_name("conversations.json")


def text(value, limit):
    return value[:limit] if isinstance(value, str) else ""


def clean_turn(turn):
    steps = turn.get("steps")
    return dict(
        user=text(turn.get("user"), 800),
        attachment=text(turn.get("attachment"), 260) or None,
        assistant=text(turn.get("assistant"), 16000) or None,
        error=text(turn.get("error"), 500) or None,
        steps=[
            dict(text=text(step.get("text"), 240), failed=step.get("failed") is True)
            for step in (steps[:80] if isinstance(steps, list) else [])
            if isinstance(step, dict) and text(step.get("text"), 240)
        ],
    )


def load():
    try:
        data = json.loads(path().read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError, RecursionError):
        return []
    sessions = []
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("turns"), list):
            continue
        sid = text(item.get("id"), 64)
        turns = [
            clean_turn(t) for t in item["turns"][-100:]
            if isinstance(t, dict) and text(t.get("user"), 800)
        ]
        if sid and turns:
            sessions.append(dict(
                id=sid, turns=turns, title=text(item.get("title"), 60),
                structure=text(item.get("structure"), 120),
                updated=text(item.get("updated"), 11),
            ))
        if len(sessions) == 30:
            break
    return sessions


def write(sessions):
    target = path()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(
        dir=target.parent, mode="w", encoding="utf-8", delete=False
    )
    name = Path(tmp.name)
    try:
        with tmp:
            json.dump(sessions[:30], tmp, ensure_ascii=False)
        name.replace(target)
    finally:
        name.unlink(missing_ok=True)


def new(structure, prompt):
    title = " ".join(prompt.split())
    if title.startswith("/"):
        title = title.replace(" ", " · ", 1)
    return dict(
        id=uuid.uuid4().hex, structure=" ".join(structure.split())[:120], title=title[:60], turns=[]
    )


def save(session):
    session["updated"] = time.strftime("%m-%d %H:%M")
    write([session] + [s for s in load() if s["id"] != session["id"]])
