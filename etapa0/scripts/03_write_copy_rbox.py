"""Etapa 0 - Script 03: Teste de escrita em copia isolada via rbox (Gate G4)."""

from __future__ import annotations

import hashlib
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import rbox
from pyrekordbox.masterdb.database import BLOB
from pyrekordbox.utils import deobfuscate
from sqlcipher3 import dbapi2 as sqlcipher

# Reutilizar helpers do script 02 sem duplicacao
sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib

mod02 = importlib.import_module("02_diff_ui_edit")

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOTS_ROOT = ROOT / "etapa0" / "data" / "snapshots"
TEST_DIR = ROOT / "etapa0" / "data" / "test_write"
DOC_PATH = ROOT / "docs" / "etapa0" / "contrato-escrita-7.2.18.md"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def check_integrity(db_path: Path) -> tuple[int, str]:
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        key = deobfuscate(BLOB)
        conn.execute(f"PRAGMA key = '{key}'")
        conn.execute("PRAGMA query_only = ON")
        cipher_errs = conn.execute("PRAGMA cipher_integrity_check").fetchall()
        quick = conn.execute("PRAGMA quick_check").fetchone()[0]
        return len(cipher_errs), quick
    finally:
        conn.close()


def diff_any(db_base: Path, db_mod: Path) -> tuple[dict[str, dict], dict[str, str], dict[str, str]]:
    """Diff completo entre duas copias (permite caminhos em snapshots ou test_write)."""
    allowed = (SNAPSHOTS_ROOT.resolve(), TEST_DIR.resolve())
    for p in (db_base, db_mod):
        assert any(a in p.resolve().parents for a in allowed), f"Caminho fora de pasta segura: {p}"

    def _open(p: Path) -> sqlcipher.Connection:
        c = sqlcipher.connect(f"file:{p.as_posix()}?mode=ro", uri=True)
        c.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
        c.execute("PRAGMA query_only = ON")
        return c

    ca, cb = _open(db_base), _open(db_mod)
    try:
        tables = sorted(
            {r[0] for r in ca.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
            | {r[0] for r in cb.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        )
        ka = dict(ca.execute("SELECT ID, ScaleName FROM djmdKey").fetchall())
        kb = dict(cb.execute("SELECT ID, ScaleName FROM djmdKey").fetchall())
        diffs: dict[str, dict] = {}
        for t in tables:
            cols_a, ra = mod02.fetch_table_rows(ca, t)
            cols_b, rb = mod02.fetch_table_rows(cb, t)
            added = {k: rb[k] for k in rb.keys() - ra.keys()}
            removed = {k: ra[k] for k in ra.keys() - rb.keys()}
            modified = {}
            for k in ra.keys() & rb.keys():
                if ra[k] != rb[k]:
                    ch = {c: (ra[k].get(c), rb[k].get(c)) for c in (cols_a or cols_b) if ra[k].get(c) != rb[k].get(c)}
                    if ch:
                        modified[k] = ch
            if added or removed or modified:
                diffs[t] = {"added": added, "removed": removed, "modified": modified}
        return diffs, ka, kb
    finally:
        ca.close()
        cb.close()


def pick_test_tracks(db_path: Path) -> list[tuple[str, str, str, str]]:
    """Escolhe 3 faixas locais: 1 Camelot, 1 Classic e 1 sem key ('0'). Devolve (id, old_key_id, target_scale, target_key_id)."""
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        conn.execute(f"PRAGMA key = '{deobfuscate(BLOB)}'")
        keys = dict(conn.execute("SELECT ScaleName, ID FROM djmdKey").fetchall())
        # Alvos Camelot ja existentes em djmdKey
        targets = [("9A", keys["9A"]), ("4A", keys["4A"]), ("8A", keys["8A"])]

        # 1) Faixa com Key Camelot diferente de 9A
        r1 = conn.execute(
            "SELECT c.ID, c.KeyID FROM djmdContent c JOIN djmdKey k ON c.KeyID = k.ID "
            "WHERE c.ServiceID = 0 AND k.ScaleName IN ('1A','2A','3A','4A','5A','6A','7A','8A') LIMIT 1"
        ).fetchone()
        # 2) Faixa com Key Classic diferente de Fm/4A
        r2 = conn.execute(
            "SELECT c.ID, c.KeyID FROM djmdContent c JOIN djmdKey k ON c.KeyID = k.ID "
            "WHERE c.ServiceID = 0 AND k.ScaleName IN ('Am','Cm','Dm','Em','Gm') LIMIT 1"
        ).fetchone()
        # 3) Faixa sem Key ('0')
        r3 = conn.execute(
            "SELECT ID, KeyID FROM djmdContent WHERE ServiceID = 0 AND (KeyID = '0' OR KeyID IS NULL OR KeyID = '') LIMIT 1"
        ).fetchone()
        chosen = [r1, r2, r3]
        assert all(chosen), f"Nao foi possivel selecionar as 3 faixas de teste: {chosen}"
        return [(r[0], r[1], targets[i][0], targets[i][1]) for i, r in enumerate(chosen)]
    finally:
        conn.close()


def run_experiment(snap_b: Path, copy_name: str, mode: str, picks: list[tuple[str, str, str, str]]) -> dict:
    dst = TEST_DIR / copy_name
    for suf in ("", "-wal", "-shm", "-journal"):
        p = dst.with_name(dst.name + suf)
        if p.exists():
            p.unlink()
    shutil.copy2(snap_b, dst)

    pre_cipher, pre_quick = check_integrity(dst)
    assert pre_cipher == 0 and pre_quick == "ok", f"Pre-integridade falhou: {(pre_cipher, pre_quick)}"

    opts = rbox.ConnectionOptions(open_mode=rbox.OpenMode.ReadWrite)
    db = rbox.MasterDb.new_with_open_options(str(dst), opts)
    try:
        db.set_unsafe_writes(True)
        for cid, _old_kid, target_scale, target_kid in picks:
            if mode == "update_content_key":
                db.update_content_key(cid, target_scale)
            elif mode == "update_content":
                item = db.get_content_by_id(cid)
                assert item is not None, f"Conteudo nao encontrado: {cid}"
                item.key_id = target_kid
                cur_tiu = int(item.track_info_updated) if (item.track_info_updated and item.track_info_updated.isdigit()) else 0
                item.track_info_updated = str(cur_tiu + 1)
                db.update_content(item)
            else:
                raise ValueError(mode)
    finally:
        db.close()

    post_cipher, post_quick = check_integrity(dst)
    assert post_cipher == 0 and post_quick == "ok", f"Pos-integridade falhou: {(post_cipher, post_quick)}"

    diffs, ka, kb = diff_any(snap_b, dst)
    return {
        "mode": mode,
        "pre": (pre_cipher, pre_quick),
        "post": (post_cipher, post_quick),
        "diffs": diffs,
        "keys_a": ka,
        "keys_b": kb,
    }


def format_experiment(res: dict) -> list[str]:
    diffs = res["diffs"]
    ka, kb = res["keys_a"], res["keys_b"]
    out = [
        f"### 2.{1 if res['mode'] == 'update_content_key' else 2} Método `rbox.{res['mode']}()`",
        "",
        f"- **Integridade pré-escrita:** `cipher_integrity_check={res['pre'][0]} erros`, `quick_check={res['pre'][1]}`",
        f"- **Integridade pós-escrita:** `cipher_integrity_check={res['post'][0]} erros`, `quick_check={res['post'][1]}`",
        f"- **Tabelas alteradas ({len(diffs)}):** `{', '.join(diffs.keys())}`",
        "",
    ]
    c_diff = diffs.get("djmdContent", {"modified": {}})
    cols_union: set[str] = set()
    out += ["| `djmdContent.ID` | Colunas alteradas | `KeyID` antes → depois | `TrackInfoUpdated` | `rb_local_usn` | `updated_at` |", "| --- | --- | --- | --- | --- | --- |"]
    for pk, ch in c_diff["modified"].items():
        cols_union.update(ch.keys())
        kid_str = "-"
        if "KeyID" in ch:
            va, vb = ch["KeyID"]
            kid_str = f"`{va}` ({ka.get(va, '0')}) → `{vb}` ({kb.get(vb, '0')})"
        tiu = f"`{ch['TrackInfoUpdated'][0]}` → `{ch['TrackInfoUpdated'][1]}`" if "TrackInfoUpdated" in ch else "_não alterada_"
        usn = f"`{ch['rb_local_usn'][0]}` → `{ch['rb_local_usn'][1]}`" if "rb_local_usn" in ch else "_não alterada_"
        upd = f"`{ch['updated_at'][1]}`" if "updated_at" in ch else "_não alterada_"
        out.append(f"| `{pk[0]}` | `{', '.join(ch.keys())}` | {kid_str} | {tiu} | {usn} | {upd} |")

    ar_diff = diffs.get("agentRegistry", {}).get("modified", {})
    luc = ar_diff.get(("localUpdateCount",))
    k_diff = diffs.get("djmdKey")
    extra_cols = sorted(cols_union - {"KeyID", "TrackInfoUpdated", "rb_local_usn", "updated_at"})
    missing_cols = sorted({"KeyID", "TrackInfoUpdated", "rb_local_usn", "updated_at"} - cols_union)

    out += [
        "",
        f"- **`djmdKey` alterada?** `{bool(k_diff)}`",
        f"- **`agentRegistry.localUpdateCount`:** `{luc if luc else 'NAO ALTERADA'}`",
        f"- **Colunas do contrato G3 em falta em `djmdContent`:** `{missing_cols if missing_cols else 'nenhuma'}`",
        f"- **Colunas extra alteradas fora do contrato G3:** `{extra_cols if extra_cols else 'nenhuma'}`",
        "",
    ]
    return out


def main() -> None:
    snaps = sorted([p for p in SNAPSHOTS_ROOT.iterdir() if p.is_dir()])
    assert snaps, "Nenhum snapshot encontrado."
    snap_b = snaps[-1] / "master.db"
    snap_b_hash_before = sha256_file(snap_b)

    TEST_DIR.mkdir(parents=True, exist_ok=True)
    picks = pick_test_tracks(snap_b)

    res_a = run_experiment(snap_b, "copy_update_content_key.db", "update_content_key", picks)
    res_b = run_experiment(snap_b, "copy_update_content.db", "update_content", picks)

    # Self-check: Snapshot B tem de permanecer bit-exact
    assert sha256_file(snap_b) == snap_b_hash_before, "ERRO CRITICO: Snapshot B foi modificado!"

    section = [
        "## 2. Gate G4 — Teste de Escrita em Cópia via `rbox==0.3.2`",
        "",
        f"> **Executado em:** `{datetime.now(timezone.utc).isoformat()}`  ",
        f"> **Base:** cópia isolada do Snapshot B (`{snap_b.parent.name}`) em `etapa0/data/test_write/`  ",
        f"> **Faixas testadas (3 locais, `ServiceID=0`):** 1 com key Camelot, 1 com key Classic, 1 sem key (`'0'`).",
        "",
    ]
    section += format_experiment(res_a)
    section += format_experiment(res_b)

    # Anexar/substituir secao 2 no documento do contrato (idempotente)
    existing = DOC_PATH.read_text(encoding="utf-8")
    marker = "\n## 2. Gate G4"
    if marker in existing:
        existing = existing.split(marker)[0]
    DOC_PATH.write_text(existing.rstrip() + "\n\n" + "\n".join(section) + "\n", encoding="utf-8")

    print(f"Relatorio G4 atualizado em: {DOC_PATH}")
    for res in (res_a, res_b):
        c_mod = res["diffs"].get("djmdContent", {}).get("modified", {})
        cols = sorted({c for ch in c_mod.values() for c in ch.keys()})
        ar = res["diffs"].get("agentRegistry", {}).get("modified", {}).get(("localUpdateCount",))
        print(f"\n[{res['mode']}] integridade pre={res['pre']} post={res['post']}")
        print(f"  tabelas={list(res['diffs'].keys())}")
        print(f"  djmdContent cols={cols} (linhas={len(c_mod)})")
        print(f"  djmdKey alterada={bool(res['diffs'].get('djmdKey'))}")
        print(f"  localUpdateCount={ar}")


if __name__ == "__main__":
    main()
