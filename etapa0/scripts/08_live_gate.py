"""Etapa 0 - Script 08: Gate G6 (teste real controlado na master.db com apply e restore)."""

from __future__ import annotations

import argparse
import ctypes
import hashlib
import importlib
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import rbox
from pyrekordbox.masterdb.database import BLOB
from pyrekordbox.utils import deobfuscate
from sqlcipher3 import dbapi2 as sqlcipher

sys.path.insert(0, str(Path(__file__).resolve().parent))
m00 = importlib.import_module("00_snapshot")

ROOT = Path(__file__).resolve().parents[2]
BACKUP_DIR = ROOT / "etapa0" / "data" / "live_gate_backup"
QUARANTINE_ROOT = ROOT / "etapa0" / "data" / "live_gate_quarantine"
MANIFEST_PATH = BACKUP_DIR / "manifest.json"
SIDECARS = ("-wal", "-shm", "-journal")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_exclusive_lock(path: Path) -> None:
    """Confirma no Windows que nenhum outro processo tem handle aberto sobre o ficheiro."""
    GENERIC_READ_WRITE = 0x80000000 | 0x40000000
    OPEN_EXISTING = 3
    INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value
    handle = ctypes.windll.kernel32.CreateFileW(
        str(path), GENERIC_READ_WRITE, 0, None, OPEN_EXISTING, 0, None
    )
    if handle == INVALID_HANDLE_VALUE:
        err = ctypes.GetLastError()
        sys.exit(f"BLOQUEADO: nao foi possivel obter lock exclusivo em {path.name} (Win32 err={err}).")
    ctypes.windll.kernel32.CloseHandle(handle)


def check_integrity(db_path: Path) -> tuple[int, str]:
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        conn.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
        conn.execute("PRAGMA query_only = ON")
        cipher_errs = conn.execute("PRAGMA cipher_integrity_check").fetchall()
        quick = conn.execute("PRAGMA quick_check").fetchone()[0]
        return len(cipher_errs), quick
    finally:
        conn.close()


def table_counts(db_path: Path) -> dict[str, int]:
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        conn.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
        return {
            t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
            for t in ("djmdContent", "djmdKey", "djmdCue", "djmdSongPlaylist")
        }
    finally:
        conn.close()


def pick_three_tracks(db_path: Path) -> list[dict]:
    """Escolhe 3 faixas locais (preferindo faixas com cues) para verificacao visual facil no RB."""
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        conn.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
        keys_by_name = dict(conn.execute("SELECT ScaleName, ID FROM djmdKey").fetchall())
        keys_by_id = dict(conn.execute("SELECT ID, ScaleName FROM djmdKey").fetchall())

        rows = conn.execute(
            "SELECT c.ID, c.Title, c.KeyID, c.TrackInfoUpdated, COUNT(q.ID) AS cues "
            "FROM djmdContent c LEFT JOIN djmdCue q ON q.ContentID = c.ID "
            "WHERE c.ServiceID = 0 AND c.Title IS NOT NULL AND c.Title != '' "
            "GROUP BY c.ID HAVING cues > 0 ORDER BY c.created_at DESC LIMIT 30"
        ).fetchall()
        assert len(rows) >= 3, "Menos de 3 faixas locais com cues encontradas."

        # Escolher 3 faixas e atribuir novas keys Camelot garantidamente diferentes das atuais
        candidate_targets = ["8A", "9A", "4A", "6A", "10A", "11A"]
        picks = []
        for cid, title, old_kid, old_tiu, cues in rows[:3]:
            old_scale = keys_by_id.get(old_kid, "0")
            new_scale = next(t for t in candidate_targets if t != old_scale and t in keys_by_name)
            picks.append({
                "content_id": cid,
                "title": title,
                "cues": cues,
                "old_key_id": old_kid,
                "old_scale": old_scale,
                "new_key_id": keys_by_name[new_scale],
                "new_scale": new_scale,
                "old_track_info_updated": old_tiu,
            })
        return picks
    finally:
        conn.close()


def do_restore_from_manifest(manifest: dict, reason: str) -> None:
    rb_dir = Path(manifest["source_dir"])
    master_db = rb_dir / "master.db"

    # 1) Validar SHA-256 e integridade do backup ANTES de tocar na BD atual
    for f in manifest["backup_files"]:
        bk_file = BACKUP_DIR / f["name"]
        assert bk_file.is_file(), f"Ficheiro de backup em falta: {bk_file}"
        actual = sha256_file(bk_file)
        assert actual == f["sha256"], f"Backup corrompido ({f['name']}): hash divergente!"

    bk_cipher, bk_quick = check_integrity(BACKUP_DIR / "master.db")
    assert bk_cipher == 0 and bk_quick == "ok", f"Backup falhou integridade: {(bk_cipher, bk_quick)}"

    # 2) Mover master.db atual (+ sidecars) para quarentena (nunca apagar)
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    q_dir = QUARANTINE_ROOT / f"{ts}_{reason}"
    q_dir.mkdir(parents=True, exist_ok=False)
    for suf in ("",) + SIDECARS:
        cur_p = rb_dir / f"master.db{suf}"
        if cur_p.is_file():
            shutil.move(str(cur_p), str(q_dir / cur_p.name))

    # 3) Copiar backup de volta bit-exact
    for f in manifest["backup_files"]:
        src = BACKUP_DIR / f["name"]
        dst = rb_dir / f["name"]
        shutil.copy2(src, dst)
        assert sha256_file(dst) == f["sha256"], f"Hash final divergente ao restaurar {f['name']}"

    # 4) Revalidar integridade no destino restaurado
    post_c, post_q = check_integrity(master_db)
    assert post_c == 0 and post_q == "ok", f"BD restaurada falhou integridade: {(post_c, post_q)}"
    print(f"Restauro concluido com sucesso ({reason}).")
    print(f"  Quarentena: {q_dir}")
    print(f"  master.db restaurada: sha256={manifest['backup_files'][0]['sha256'][:16]}... | integridade=(0, 'ok')")


def cmd_apply() -> None:
    if MANIFEST_PATH.exists():
        sys.exit(
            f"BLOQUEADO: ja existe um backup ativo em {BACKUP_DIR}. "
            "Corre 'restore' primeiro (ou arquiva o backup) antes de novo 'apply'."
        )

    m00.check_rekordbox_closed()
    master_db = m00.locate_master_db()
    rb_dir = master_db.parent
    check_exclusive_lock(master_db)

    # Pre-validacao na original (modo ReadOnly)
    pre_c, pre_q = check_integrity(master_db)
    assert pre_c == 0 and pre_q == "ok", f"Original falhou pre-integridade: {(pre_c, pre_q)}"
    pre_counts = table_counts(master_db)

    # Backup completo e isolado (+ sidecars se existirem)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    sources = [master_db] + [
        rb_dir / f"master.db{s}" for s in SIDECARS if (rb_dir / f"master.db{s}").is_file()
    ]
    backup_files = []
    for src in sources:
        dst = BACKUP_DIR / src.name
        src_hash = sha256_file(src)
        shutil.copy2(src, dst)
        dst_hash = sha256_file(dst)
        assert src_hash == dst_hash, f"Hash divergente no backup de {src.name}"
        backup_files.append({"name": dst.name, "size_bytes": dst.stat().st_size, "sha256": dst_hash})

    bk_c, bk_q = check_integrity(BACKUP_DIR / "master.db")
    assert bk_c == 0 and bk_q == "ok", f"Copia de backup falhou integridade: {(bk_c, bk_q)}"

    picks = pick_three_tracks(BACKUP_DIR / "master.db")
    manifest = {
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "source_dir": str(rb_dir),
        "backup_files": backup_files,
        "pre_counts": pre_counts,
        "changes": picks,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    # Escrita controlada na master.db real usando contrato G3/G4: rbox.update_content + track_info_updated + 1
    try:
        opts = rbox.ConnectionOptions(open_mode=rbox.OpenMode.ReadWrite)
        db = rbox.MasterDb.new_with_open_options(str(master_db), opts)
        try:
            db.set_unsafe_writes(True)
            for p in picks:
                item = db.get_content_by_id(p["content_id"])
                assert item is not None, f"Faixa nao encontrada: {p['content_id']}"
                assert item.key_id == p["old_key_id"], f"Guarda otimista falhou em {p['content_id']}"
                item.key_id = p["new_key_id"]
                cur_tiu = int(item.track_info_updated) if (item.track_info_updated and item.track_info_updated.isdigit()) else 0
                item.track_info_updated = str(cur_tiu + 1)
                db.update_content(item)
        finally:
            db.close()

        # Pos-validacao obrigatoria
        post_c, post_q = check_integrity(master_db)
        assert post_c == 0 and post_q == "ok", f"Pos-integridade falhou: {(post_c, post_q)}"
        post_counts = table_counts(master_db)
        assert post_counts == pre_counts, f"Contagens de tabelas alteradas: {pre_counts} -> {post_counts}"

        # Confirmar que as 3 KeyIDs foram gravadas
        conn = sqlcipher.connect(f"file:{master_db.as_posix()}?mode=ro", uri=True)
        try:
            conn.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
            for p in picks:
                actual_kid = conn.execute("SELECT KeyID FROM djmdContent WHERE ID = ?", (p["content_id"],)).fetchone()[0]
                assert actual_kid == p["new_key_id"], f"KeyID nao gravada em {p['content_id']}: {actual_kid}"
        finally:
            conn.close()

        manifest["post_write_sha256"] = sha256_file(master_db)
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    except Exception as exc:
        print(f"ERRO durante apply ({exc}) — a executar rollback automatico...", file=sys.stderr)
        do_restore_from_manifest(manifest, reason="auto_rollback_error")
        raise

    print("Gate G6 (apply) concluido com sucesso!")
    print(f"  Backup isolado: {BACKUP_DIR} (sha256={backup_files[0]['sha256'][:16]}...)")
    print(f"  Integridade pre=(0, 'ok') | pos=(0, 'ok') | contagens inalteradas={post_counts}")
    print("\n3 faixas alteradas na master.db real:")
    for p in picks:
        print(f"  - ID={p['content_id']} | {p['title']} (cues={p['cues']}) | {p['old_scale']} -> {p['new_scale']}")


def cmd_restore() -> None:
    assert MANIFEST_PATH.is_file(), f"Manifesto de backup nao encontrado em {MANIFEST_PATH}."
    m00.check_rekordbox_closed()
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    master_db = Path(manifest["source_dir"]) / "master.db"
    if master_db.is_file():
        check_exclusive_lock(master_db)
    do_restore_from_manifest(manifest, reason="manual_restore")


def main() -> None:
    parser = argparse.ArgumentParser(description="Gate G6: teste real controlado na master.db")
    parser.add_argument("action", choices=["apply", "restore"])
    args = parser.parse_args()
    if args.action == "apply":
        cmd_apply()
    else:
        cmd_restore()


if __name__ == "__main__":
    main()
