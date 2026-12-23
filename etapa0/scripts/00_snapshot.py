"""Etapa 0 - Script 00: Snapshot isolado e inventario da pasta do Rekordbox."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import psutil
import rbox

BLOCKED_PROCESSES = {"rekordbox.exe", "rekordboxagent.exe"}
SIDECAR_SUFFIXES = ("-wal", "-shm", "-journal")
SNAPSHOTS_ROOT = Path(__file__).resolve().parents[1] / "data" / "snapshots"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_rekordbox_closed() -> None:
    running = []
    for proc in psutil.process_iter(["pid", "name"]):
        name = (proc.info.get("name") or "").lower()
        if name in BLOCKED_PROCESSES:
            running.append(f"{proc.info['name']} (PID {proc.info['pid']})")
    if running or rbox.is_rekordbox_running():
        detail = ", ".join(running) if running else "detetado via rbox.is_rekordbox_running()"
        sys.exit(f"BLOQUEADO: fecha o Rekordbox e o rekordboxAgent antes do snapshot ({detail}).")


def locate_master_db() -> Path:
    try:
        loc = rbox.locate_library()
        if loc and getattr(loc, "master_db", None):
            p = Path(loc.master_db)
            if p.is_file():
                return p
    except Exception:
        pass
    p = Path(rbox.master_db_path())
    if p.is_file():
        return p
    fallback = Path(os.environ.get("APPDATA", "")) / "Pioneer" / "rekordbox" / "master.db"
    if fallback.is_file():
        return fallback
    sys.exit("ERRO: master.db nao encontrada.")


def list_folder_inventory(rb_dir: Path) -> list[dict]:
    items = []
    for entry in sorted(rb_dir.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        stat = entry.stat()
        items.append({
            "name": entry.name,
            "is_dir": entry.is_dir(),
            "size_bytes": 0 if entry.is_dir() else stat.st_size,
            "mtime_utc": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        })
    return items


def main() -> None:
    check_rekordbox_closed()

    master_db = locate_master_db()
    rb_dir = master_db.parent
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    snap_dir = SNAPSHOTS_ROOT / ts
    snap_dir.mkdir(parents=True, exist_ok=False)

    sources = [master_db] + [
        master_db.with_name(master_db.name + s)
        for s in SIDECAR_SUFFIXES
        if master_db.with_name(master_db.name + s).is_file()
    ]

    copied = []
    for src in sources:
        dst = snap_dir / src.name
        src_hash = sha256_file(src)
        shutil.copy2(src, dst)
        dst_hash = sha256_file(dst)
        # Self-check: copia tem de ser bit-exact
        assert src_hash == dst_hash, f"Hash divergente ao copiar {src.name}"
        stat = dst.stat()
        copied.append({
            "name": dst.name,
            "size_bytes": stat.st_size,
            "sha256": dst_hash,
            "mtime_utc": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        })

    inventory = list_folder_inventory(rb_dir)
    manifest = {
        "timestamp_utc": ts,
        "source_dir": str(rb_dir),
        "files": copied,
        "rekordbox_folder_inventory": inventory,
    }
    (snap_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print(f"Snapshot criado em: {snap_dir}")
    print(f"Origem: {rb_dir}")
    print("\nFicheiros copiados:")
    for f in copied:
        print(f"  - {f['name']} ({f['size_bytes']:,} bytes) sha256={f['sha256'][:16]}...")
    print("\nInventario da pasta do Rekordbox:")
    for item in inventory:
        kind = "<DIR>" if item["is_dir"] else f"{item['size_bytes']:,} bytes"
        print(f"  - {item['name']} ({kind})")


if __name__ == "__main__":
    main()
