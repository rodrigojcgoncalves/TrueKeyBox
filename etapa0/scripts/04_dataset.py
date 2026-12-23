"""Etapa 0 - Script 04: Selecao do dataset de benchmark a partir da copia da master.db."""

from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

import rbox

# Reutilizar o parser de ScaleName do script 01
sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib

mod01 = importlib.import_module("01_inspect_schema")

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOTS_ROOT = ROOT / "etapa0" / "data" / "snapshots"
OUT_CSV = ROOT / "etapa0" / "data" / "dataset_benchmark.csv"

ACID_PLAYLIST_ID = "841597671"      # 20 faixas
SCHRANZ_PLAYLIST_ID = "1742669849"  # 98 faixas -> amostra deterministica de 40
SCHRANZ_LIMIT = 40
DIVERGENT_LIMIT = 20                # 20 faixas adicionais onde RB != Comentario/KeyFinder
SUPPORTED_EXTS = {".wav", ".aif", ".aiff", ".flac", ".mp3"}


def parse_comment_key(comment: str | None) -> str | None:
    """Extrai key Camelot no inicio do comentario (padrao KeyFinder/MixedInKey, ex: '9A', '5A - ...')."""
    if not comment:
        return None
    m = re.match(r"^\s*(0?(?:1[0-2]|[1-9])[ABab])(?:\s|$|[-–/|])", comment)
    if not m:
        return None
    tok = m.group(1)
    return f"{int(tok[:-1])}{tok[-1].upper()}"


def normalize_rb_key(scale_name: str | None) -> str:
    if not scale_name or scale_name == "0":
        return ""
    parsed = mod01.parse_scale_name(scale_name)
    return parsed[2] if parsed else ""


def latest_snapshot_db() -> Path:
    snaps = sorted([p for p in SNAPSHOTS_ROOT.iterdir() if p.is_dir()])
    assert snaps, "Nenhum snapshot em etapa0/data/snapshots/."
    db = snaps[-1] / "master.db"
    assert SNAPSHOTS_ROOT in db.resolve().parents
    return db


def main() -> None:
    snap = latest_snapshot_db()
    db = rbox.MasterDb.new_with_open_options(str(snap), rbox.ConnectionOptions(open_mode=rbox.OpenMode.ReadOnly))
    try:
        keys = {k.id: k.name for k in db.get_keys()}
        contents = {c.id: c for c in db.get_contents() if c.service_id == 0}

        selected: list[dict] = []
        seen: set[str] = set()

        def add_track(cid: str, group: str) -> bool:
            if cid in seen or cid not in contents:
                return False
            c = contents[cid]
            path = (c.folder_path or "").strip()
            ext = Path(path).suffix.lower()
            if not path or ext not in SUPPORTED_EXTS:
                return False
            rb_raw = keys.get(c.key_id or "", "") if c.key_id and c.key_id != "0" else ""
            rb_cam = normalize_rb_key(rb_raw)
            cmt_cam = parse_comment_key(c.commnt)
            seen.add(cid)
            selected.append({
                "content_id": cid,
                "group": group,
                "title": (c.title or "").strip(),
                "ext": ext,
                "folder_path": path,
                "rb_key_raw": rb_raw,
                "rb_key_camelot": rb_cam,
                "comment_key_camelot": cmt_cam or "",
                "comment_raw": (c.commnt or "").replace("\r", " ").replace("\n", " ").strip()[:80],
            })
            return True

        # 1) Playlist acid (todas)
        for s in db.get_playlist_songs(ACID_PLAYLIST_ID):
            add_track(s.content_id, "acid")

        # 2) Playlist schranz (amostra deterministica espacada de 40)
        schranz_ids = [s.content_id for s in db.get_playlist_songs(SCHRANZ_PLAYLIST_ID) if s.content_id not in seen]
        step = max(1, len(schranz_ids) / SCHRANZ_LIMIT)
        picked_schranz = [schranz_ids[int(i * step)] for i in range(min(SCHRANZ_LIMIT, len(schranz_ids)))]
        for cid in picked_schranz:
            add_track(cid, "schranz")

        # 3) Amostra onde Rekordbox != Comentario/KeyFinder (para medir concordancia real RB vs KF)
        divergent = [
            c.id
            for c in sorted(contents.values(), key=lambda x: x.id)
            if c.id not in seen
            and parse_comment_key(c.commnt)
            and normalize_rb_key(keys.get(c.key_id or "", ""))
            and normalize_rb_key(keys.get(c.key_id or "", "")) != parse_comment_key(c.commnt)
        ]
        if divergent:
            dstep = max(1, len(divergent) / DIVERGENT_LIMIT)
            for i in range(min(DIVERGENT_LIMIT, len(divergent))):
                add_track(divergent[int(i * dstep)], "rb_vs_keyfinder")
    finally:
        db.close()

    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "content_id", "group", "title", "ext", "folder_path",
        "rb_key_raw", "rb_key_camelot", "comment_key_camelot", "comment_raw",
    ]
    with OUT_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames)
        w.writeheader()
        w.writerows(selected)

    assert len(selected) >= 50, f"Dataset demasiado pequeno: {len(selected)}"
    by_grp: dict[str, int] = {}
    for r in selected:
        by_grp[r["group"]] = by_grp.get(r["group"], 0) + 1
    with_cmt = sum(1 for r in selected if r["comment_key_camelot"])
    print(f"Dataset privado gravado em: {OUT_CSV}")
    print(f"Total faixas: {len(selected)} | grupos: {by_grp} | com key nos comentarios: {with_cmt}")


if __name__ == "__main__":
    main()
