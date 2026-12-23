"""Etapa 0 - Script 02: Diff linha-a-linha entre Snapshot A e Snapshot B (Gate G3)."""

from __future__ import annotations

import argparse
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from pyrekordbox.masterdb.database import BLOB
from pyrekordbox.utils import deobfuscate
from sqlcipher3 import dbapi2 as sqlcipher

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOTS_ROOT = ROOT / "etapa0" / "data" / "snapshots"
OUT_PATH = ROOT / "docs" / "etapa0" / "contrato-escrita-7.2.18.md"
DEFAULT_SNAP_A = "20261223T170145Z"

SENSITIVE_COLS = {
    "Title", "Subtitle", "FolderPath", "FileNameL", "FileNameS", "Commnt",
    "Lyricist", "Composer", "OrgArtist", "Remixer", "ImagePath", "AnalysisDataPath",
    "str_1", "text_1", "id_1", "Name",
}


def open_ro(db_path: Path) -> sqlcipher.Connection:
    assert SNAPSHOTS_ROOT in db_path.resolve().parents, f"Recusado fora de snapshots: {db_path}"
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    key = deobfuscate(BLOB)
    conn.execute(f"PRAGMA key = '{key}'")
    conn.execute("PRAGMA query_only = ON")
    return conn


def sanitize(table: str, col: str, val: object) -> str:
    if val is None:
        return "NULL"
    # Preservar ScaleName e registry_id legiveis; mascarar campos pessoais/tokens
    if table == "djmdKey" and col == "ScaleName":
        return repr(val)
    if table == "agentRegistry" and col == "registry_id":
        return repr(val)
    if col in SENSITIVE_COLS:
        s = str(val)
        return f"<masked len={len(s)}>"
    return repr(val)


def fetch_table_rows(conn: sqlcipher.Connection, table: str) -> tuple[list[str], dict[tuple, dict]]:
    cur = conn.cursor()
    info = cur.execute(f'PRAGMA table_info("{table}")').fetchall()
    cols = [c[1] for c in info]
    pks = [c[1] for c in sorted([c for c in info if c[5] > 0], key=lambda c: c[5])]
    if pks:
        sel_cols = cols
        rows = cur.execute(f'SELECT {", ".join(f"\"{c}\"" for c in cols)} FROM "{table}"').fetchall()
        data = {tuple(row[cols.index(pk)] for pk in pks): dict(zip(cols, row)) for row in rows}
    else:
        sel_cols = ["rowid"] + cols
        rows = cur.execute(f'SELECT rowid, {", ".join(f"\"{c}\"" for c in cols)} FROM "{table}"').fetchall()
        data = {(row[0],): dict(zip(sel_cols, row)) for row in rows}
    return cols, data


def diff_dbs(db_a: Path, db_b: Path) -> tuple[dict[str, dict], dict[str, str], dict[str, str]]:
    ca, cb = open_ro(db_a), open_ro(db_b)
    try:
        tables_a = {r[0] for r in ca.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        tables_b = {r[0] for r in cb.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        all_tables = sorted(tables_a | tables_b)

        keys_a = dict(ca.execute("SELECT ID, ScaleName FROM djmdKey").fetchall())
        keys_b = dict(cb.execute("SELECT ID, ScaleName FROM djmdKey").fetchall())

        diffs: dict[str, dict] = {}
        for t in all_tables:
            cols_a, rows_a = fetch_table_rows(ca, t) if t in tables_a else ([], {})
            cols_b, rows_b = fetch_table_rows(cb, t) if t in tables_b else ([], {})
            added = {k: rows_b[k] for k in rows_b.keys() - rows_a.keys()}
            removed = {k: rows_a[k] for k in rows_a.keys() - rows_b.keys()}
            modified = {}
            for k in rows_a.keys() & rows_b.keys():
                ra, rb = rows_a[k], rows_b[k]
                if ra != rb:
                    changes = {c: (ra.get(c), rb.get(c)) for c in (cols_a or cols_b) if ra.get(c) != rb.get(c)}
                    if changes:
                        modified[k] = changes
            if added or removed or modified:
                diffs[t] = {"added": added, "removed": removed, "modified": modified}
        return diffs, keys_a, keys_b
    finally:
        ca.close()
        cb.close()


def classify_key_style(scale_name: str | None) -> str:
    if not scale_name:
        return "vazio"
    s = scale_name.strip()
    if len(s) in (2, 3) and s[:-1].isdigit() and s[-1].upper() in ("A", "B"):
        return "Camelot"
    return "Classic/Outro"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", action="store_true", help="Corre 00_snapshot.py antes do diff")
    parser.add_argument("--snap-a", default=DEFAULT_SNAP_A)
    parser.add_argument("--snap-b", default=None)
    args = parser.parse_args()

    if args.snapshot:
        subprocess.run([sys.executable, str(Path(__file__).with_name("00_snapshot.py"))], check=True)

    snaps = sorted([p.name for p in SNAPSHOTS_ROOT.iterdir() if p.is_dir()])
    snap_a = args.snap_a
    snap_b = args.snap_b or snaps[-1]
    assert snap_a in snaps, f"Snapshot A nao encontrado: {snap_a}"
    assert snap_b in snaps and snap_b != snap_a, f"Snapshot B invalido ({snap_b}) vs A ({snap_a})"

    db_a = SNAPSHOTS_ROOT / snap_a / "master.db"
    db_b = SNAPSHOTS_ROOT / snap_b / "master.db"
    diffs, keys_a, keys_b = diff_dbs(db_a, db_b)

    lines = [
        "# Etapa 0 — Contrato de Escrita do Rekordbox 7.2.18 (Gates G3 e G4)",
        "",
        f"> **Gerado em:** `{datetime.now(timezone.utc).isoformat()}`  ",
        f"> **Snapshot A (antes):** `{snap_a}`  ",
        f"> **Snapshot B (depois de editar 1 Key na UI):** `{snap_b}`",
        "",
        "## 1. Gate G3 — Diff linha-a-linha (Snapshot A → Snapshot B)",
        "",
        f"Total de tabelas com alterações (entre todas as tabelas de `master.db`): **{len(diffs)}**.",
        "",
        "| Tabela | Adicionadas | Removidas | Modificadas |",
        "| --- | ---: | ---: | ---: |",
    ]
    for t, d in diffs.items():
        lines.append(f"| `{t}` | {len(d['added'])} | {len(d['removed'])} | {len(d['modified'])} |")

    # Destaque djmdContent
    lines += ["", "### 1.1 Alterações em `djmdContent`", ""]
    c_diff = diffs.get("djmdContent")
    if not c_diff:
        lines.append("_Nenhuma alteração detetada em `djmdContent`!_")
    else:
        for pk, changes in c_diff["modified"].items():
            lines.append(f"**Registo `ID={pk[0]}`** (colunas alteradas: `{', '.join(changes.keys())}`):")
            lines += ["", "| Coluna | Snapshot A | Snapshot B | Nota |", "| --- | --- | --- | --- |"]
            for col, (va, vb) in changes.items():
                note = ""
                if col == "KeyID":
                    sa, sb = keys_a.get(va), keys_b.get(vb)
                    note = f"`{sa}` ({classify_key_style(sa)}) → `{sb}` ({classify_key_style(sb)})"
                lines.append(f"| `{col}` | `{sanitize('djmdContent', col, va)}` | `{sanitize('djmdContent', col, vb)}` | {note} |")
            lines.append("")

    # Destaque djmdKey
    lines += ["### 1.2 Alterações em `djmdKey`", ""]
    k_diff = diffs.get("djmdKey")
    if not k_diff:
        lines.append("- **Nenhuma linha criada, removida ou modificada em `djmdKey`** (manteve 50 entradas).")
    else:
        for kind in ("added", "removed", "modified"):
            if k_diff[kind]:
                lines.append(f"- **`{kind}` ({len(k_diff[kind])}):**")
                for pk, row in k_diff[kind].items():
                    lines.append(f"  - `PK={pk}`: `{row}`")

    # Destaque agentRegistry
    lines += ["", "### 1.3 Alterações em `agentRegistry`", ""]
    ar_diff = diffs.get("agentRegistry")
    if not ar_diff:
        lines.append("- Nenhuma alteração em `agentRegistry`.")
    else:
        for pk, changes in ar_diff["modified"].items():
            lines.append(f"**`registry_id={pk[0]}`:**")
            lines += ["", "| Coluna | Snapshot A | Snapshot B |", "| --- | --- | --- |"]
            for col, (va, vb) in changes.items():
                lines.append(f"| `{col}` | `{sanitize('agentRegistry', col, va)}` | `{sanitize('agentRegistry', col, vb)}` |")
            lines.append("")
        for kind in ("added", "removed"):
            if ar_diff[kind]:
                lines.append(f"- `{kind}`: `{list(ar_diff[kind].keys())}`")

    # Outras tabelas alteradas (ruido de abertura/fecho do Rekordbox vs edicao)
    other_tables = [t for t in diffs if t not in ("djmdContent", "djmdKey", "agentRegistry")]
    lines += ["", "### 1.4 Outras tabelas alteradas durante a sessão do Rekordbox", ""]
    if not other_tables:
        lines.append("- Nenhuma outra tabela alterada.")
    else:
        for t in other_tables:
            d = diffs[t]
            lines.append(f"#### `{t}` (+{len(d['added'])} / -{len(d['removed'])} / ~{len(d['modified'])})")
            for pk, changes in list(d["modified"].items())[:10]:
                cols_summary = ", ".join(
                    f"`{c}`: `{sanitize(t, c, va)}` → `{sanitize(t, c, vb)}`"
                    for c, (va, vb) in changes.items()
                )
                lines.append(f"- mod `PK={pk}`: {cols_summary}")
            for pk in list(d["added"].keys())[:5]:
                lines.append(f"- add `PK={pk}`")
            for pk in list(d["removed"].keys())[:5]:
                lines.append(f"- del `PK={pk}`")
            lines.append("")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"Diff gravado em: {OUT_PATH}")
    print(f"Tabelas alteradas ({len(diffs)}): {list(diffs.keys())}")
    if c_diff:
        for pk, ch in c_diff["modified"].items():
            if "KeyID" in ch:
                va, vb = ch["KeyID"]
                print(f"  djmdContent ID={pk[0]}: KeyID {va} ({keys_a.get(va)}) -> {vb} ({keys_b.get(vb)}) | cols={list(ch.keys())}")
    print(f"  djmdKey alterada? {bool(k_diff)}")
    if ar_diff and ("localUpdateCount",) in ar_diff["modified"]:
        print(f"  agentRegistry.localUpdateCount: {ar_diff['modified'][('localUpdateCount',)]}")


if __name__ == "__main__":
    main()
