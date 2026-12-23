"""Etapa 0 - Script 01: Inspecao de esquema (Gates G1 e G2) na copia da master.db."""

from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import rbox
from pyrekordbox.masterdb.database import BLOB
from pyrekordbox.utils import deobfuscate
from sqlcipher3 import dbapi2 as sqlcipher

ROOT = Path(__file__).resolve().parents[2]
SNAPSHOTS_ROOT = ROOT / "etapa0" / "data" / "snapshots"
OUT_DIR = ROOT / "docs" / "etapa0"

# Mapeamento canonico: (tonica 0..11 onde C=0, modo 'M'|'m') -> Camelot
TONIC_MAP = {
    "c": 0, "b#": 0,
    "c#": 1, "db": 1,
    "d": 2,
    "d#": 3, "eb": 3,
    "e": 4, "fb": 4,
    "f": 5, "e#": 5,
    "f#": 6, "gb": 6,
    "g": 7,
    "g#": 8, "ab": 8,
    "a": 9,
    "a#": 10, "bb": 10,
    "b": 11, "cb": 11,
}
CAMELOT_FROM_CANON = {
    (8, "m"): "1A", (11, "M"): "1B",
    (3, "m"): "2A", (6, "M"): "2B",
    (10, "m"): "3A", (1, "M"): "3B",
    (5, "m"): "4A", (8, "M"): "4B",
    (0, "m"): "5A", (3, "M"): "5B",
    (7, "m"): "6A", (10, "M"): "6B",
    (2, "m"): "7A", (5, "M"): "7B",
    (9, "m"): "8A", (0, "M"): "8B",
    (4, "m"): "9A", (7, "M"): "9B",
    (11, "m"): "10A", (2, "M"): "10B",
    (6, "m"): "11A", (9, "M"): "11B",
    (1, "m"): "12A", (4, "M"): "12B",
}
CANON_FROM_CAMELOT = {v: k for k, v in CAMELOT_FROM_CANON.items()}
OPENKEY_TO_CAMELOT_NUM = {((i - 8) % 12) + 1: i for i in range(1, 13)}


def parse_scale_name(raw: str | None) -> tuple[int, str, str, str] | None:
    """Devolve (tonica, modo, camelot, estilo) ou None se nao interpretavel."""
    if not raw:
        return None
    s = raw.strip()
    m = re.fullmatch(r"0?([1-9]|1[0-2])([ABab])", s)
    if m:
        cam = f"{int(m.group(1))}{m.group(2).upper()}"
        t, mode = CANON_FROM_CAMELOT[cam]
        return (t, mode, cam, "camelot")
    m = re.fullmatch(r"0?([1-9]|1[0-2])([mdMD])", s)
    if m:
        cnum = OPENKEY_TO_CAMELOT_NUM[int(m.group(1))]
        cam = f"{cnum}{'A' if m.group(2).lower() == 'm' else 'B'}"
        t, mode = CANON_FROM_CAMELOT[cam]
        return (t, mode, cam, "openkey")
    m = re.fullmatch(r"([A-Ga-g])([#b]?)\s*(min|minor|m|maj|major)?", s, re.IGNORECASE)
    if m:
        note = (m.group(1) + m.group(2)).lower()
        qual = (m.group(3) or "").lower()
        mode = "m" if qual in ("m", "min", "minor") else "M"
        t = TONIC_MAP[note]
        return (t, mode, CAMELOT_FROM_CANON[(t, mode)], "classic")
    return None


def latest_snapshot_db() -> Path:
    snaps = sorted([p for p in SNAPSHOTS_ROOT.iterdir() if p.is_dir()])
    if not snaps:
        sys.exit("ERRO: nenhum snapshot em etapa0/data/snapshots/. Corre 00_snapshot.py primeiro.")
    db = snaps[-1] / "master.db"
    # Guarda de seguranca: garantir que abrimos sempre a copia dentro de etapa0/data/snapshots
    assert SNAPSHOTS_ROOT in db.resolve().parents, f"Caminho fora dos snapshots: {db}"
    assert db.is_file(), f"master.db em falta no snapshot: {db}"
    return db


def open_raw_sqlcipher_ro(db_path: Path) -> sqlcipher.Connection:
    conn = sqlcipher.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    key = deobfuscate(BLOB)
    conn.execute(f"PRAGMA key = '{key}'")
    conn.execute("PRAGMA query_only = ON")
    return conn


def main() -> None:
    db_path = latest_snapshot_db()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1) Gate G1 via rbox (ReadOnly)
    opts = rbox.ConnectionOptions(open_mode=rbox.OpenMode.ReadOnly)
    rb = rbox.MasterDb.new_with_open_options(str(db_path), opts)
    rbox_keys = rb.get_keys()
    rbox_contents = rb.get_contents()
    rbox_playlists = rb.get_playlists()
    rbox_playlist_songs_count = sum(len(rb.get_playlist_songs(p.id)) for p in rbox_playlists)
    rbox_agents = rb.get_agent_registries()
    rbox_usn = rb.get_local_usn()
    rb.close()

    # 2) Inspecao completa via SQLCipher bruto (ReadOnly)
    conn = open_raw_sqlcipher_ro(db_path)
    cur = conn.cursor()

    cipher_version = cur.execute("PRAGMA cipher_version").fetchone()[0]
    journal_mode = cur.execute("PRAGMA journal_mode").fetchone()[0]
    cipher_check = cur.execute("PRAGMA cipher_integrity_check").fetchall()
    quick_check = cur.execute("PRAGMA quick_check").fetchall()
    assert quick_check == [("ok",)], f"quick_check falhou: {quick_check}"

    # Esquema de todas as tabelas djmd* e agentRegistry
    tables = [
        r[0]
        for r in cur.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND (name LIKE 'djmd%' OR name = 'agentRegistry') ORDER BY name"
        ).fetchall()
    ]
    schema_tables: dict[str, list[dict]] = {}
    table_counts: dict[str, int] = {}
    for t in tables:
        cols = cur.execute(f'PRAGMA table_info("{t}")').fetchall()
        schema_tables[t] = [
            {"name": c[1], "type": c[2], "notnull": bool(c[3]), "default": c[4], "pk": bool(c[5])}
            for c in cols
        ]
        table_counts[t] = cur.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]

    # Self-check cruzado: rbox vs SQLCipher bruto
    assert len(rbox_keys) == table_counts["djmdKey"], "Divergencia rbox vs SQL em djmdKey"
    assert len(rbox_contents) == table_counts["djmdContent"], "Divergencia rbox vs SQL em djmdContent"
    assert len(rbox_playlists) == table_counts["djmdPlaylist"], "Divergencia rbox vs SQL em djmdPlaylist"
    assert rbox_playlist_songs_count == table_counts["djmdSongPlaylist"], "Divergencia rbox vs SQL em djmdSongPlaylist"

    # Fingerprint deterministico do esquema (sem dados pessoais)
    canonical_schema_json = json.dumps(schema_tables, sort_keys=True, separators=(",", ":"))
    schema_sha256 = hashlib.sha256(canonical_schema_json.encode("utf-8")).hexdigest()
    fingerprint = {
        "rekordbox_version": "7.2.18",
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "cipher_version": cipher_version,
        "schema_sha256": schema_sha256,
        "tables": schema_tables,
    }
    fp_path = OUT_DIR / "schema-fingerprint-7.2.18.json"
    fp_path.write_text(json.dumps(fingerprint, indent=2), encoding="utf-8")

    # 3) Analise detalhada de djmdKey + uso em djmdContent
    key_cols = [c["name"] for c in schema_tables["djmdKey"]]
    key_rows = cur.execute(f'SELECT {", ".join(key_cols)} FROM djmdKey ORDER BY CAST(ID AS INTEGER), ID').fetchall()

    usage_all = dict(cur.execute("SELECT KeyID, COUNT(*) FROM djmdContent GROUP BY KeyID").fetchall())
    usage_local = dict(
        cur.execute("SELECT KeyID, COUNT(*) FROM djmdContent WHERE ServiceID = 0 GROUP BY KeyID").fetchall()
    )
    keyid_types = cur.execute(
        "SELECT typeof(KeyID), CASE WHEN KeyID IS NULL THEN '<NULL>' WHEN KeyID='' THEN '<EMPTY>' "
        "WHEN KeyID='0' OR KeyID=0 THEN '<ZERO>' ELSE '<NON-EMPTY>' END, COUNT(*) "
        "FROM djmdContent GROUP BY 1, 2 ORDER BY 3 DESC"
    ).fetchall()

    # Agrupar entradas de djmdKey por (tonica, modo) para identificar canonicas vs aliases
    parsed_keys = []
    by_canon: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for row in key_rows:
        rec = dict(zip(key_cols, row))
        kid = rec["ID"]
        sname = rec.get("ScaleName")
        parsed = parse_scale_name(sname)
        entry = {
            "id": kid,
            "scale_name": sname,
            "parsed": parsed,
            "count_all": usage_all.get(kid, 0),
            "count_local": usage_local.get(kid, 0),
            "usn": rec.get("usn"),
            "rb_local_usn": rec.get("rb_local_usn"),
            "created_at": rec.get("created_at"),
            "updated_at": rec.get("updated_at"),
        }
        parsed_keys.append(entry)
        if parsed:
            by_canon[(parsed[0], parsed[1])].append(entry)

    # Classificacao: se existe entrada classic e/ou mais usada com ID baixo (1..24), marcar candidata canonica
    for canon_key, group in by_canon.items():
        # Heuristica de classificacao inicial: preferir ID <= 24 ou classic com maior uso local
        group_sorted = sorted(
            group,
            key=lambda e: (
                0 if (str(e["id"]).isdigit() and int(e["id"]) <= 24) else 1,
                0 if e["parsed"][3] == "classic" else 1,
                -e["count_local"],
            ),
        )
        for idx, e in enumerate(group_sorted):
            e["classificacao"] = "canonica" if idx == 0 else "alias"
    for e in parsed_keys:
        if not e["parsed"]:
            e["classificacao"] = "nao_interpretavel"

    # 4) ServiceID em djmdContent
    service_dist = cur.execute(
        "SELECT ServiceID, typeof(ServiceID), COUNT(*) FROM djmdContent GROUP BY 1, 2 ORDER BY 3 DESC"
    ).fetchall()

    # 5) Colunas candidatas a Date Added e USN em djmdContent
    content_col_names = {c["name"] for c in schema_tables["djmdContent"]}
    date_candidates = [c for c in ("StockDate", "DateCreated", "ReleaseDate", "created_at", "updated_at") if c in content_col_names]
    date_stats = []
    for col in date_candidates:
        non_null, non_empty, mn, mx = cur.execute(
            f'SELECT COUNT("{col}"), SUM(CASE WHEN "{col}" IS NOT NULL AND "{col}" != \'\' THEN 1 ELSE 0 END), '
            f'MIN(NULLIF("{col}", \'\')), MAX(NULLIF("{col}", \'\')) FROM djmdContent WHERE ServiceID = 0'
        ).fetchone()
        date_stats.append((col, non_null, non_empty, mn, mx))

    usn_cols = [c for c in ("usn", "rb_local_usn", "rb_local_synced", "rb_local_deleted") if c in content_col_names]
    usn_stats = []
    for col in usn_cols:
        mn, mx, distinct = cur.execute(
            f'SELECT MIN("{col}"), MAX("{col}"), COUNT(DISTINCT "{col}") FROM djmdContent'
        ).fetchone()
        usn_stats.append((col, mn, mx, distinct))

    # 6) djmdPlaylist: Attribute, SmartList e estrutura de arvore (sem nomes pessoais)
    pl_cols = {c["name"] for c in schema_tables["djmdPlaylist"]}
    smart_col = "SmartList" if "SmartList" in pl_cols else None
    if smart_col:
        pl_dist = cur.execute(
            'SELECT Attribute, CASE WHEN SmartList IS NOT NULL AND SmartList != \'\' THEN 1 ELSE 0 END, '
            'COUNT(*) FROM djmdPlaylist GROUP BY 1, 2 ORDER BY 1, 2'
        ).fetchall()
    else:
        pl_dist = cur.execute(
            "SELECT Attribute, 0, COUNT(*) FROM djmdPlaylist GROUP BY 1 ORDER BY 1"
        ).fetchall()

    # 7) agentRegistry (sem expor valores str_1 que possam conter emails/paths/tokens)
    ar_cols = [c["name"] for c in schema_tables["agentRegistry"]]
    ar_rows = cur.execute(f'SELECT {", ".join(ar_cols)} FROM agentRegistry ORDER BY registry_id').fetchall()
    ar_sanitized = []
    for row in ar_rows:
        rec = dict(zip(ar_cols, row))
        # Sanitizar str_1/text_1 para nao verter emails, tokens ou caminhos
        str_val = rec.get("str_1")
        id_val = rec.get("id_1")
        ar_sanitized.append({
            "registry_id": rec.get("registry_id"),
            "has_id_1": bool(id_val),
            "int_1": rec.get("int_1"),
            "has_str_1": bool(str_val),
            "str_1_len": len(str_val) if isinstance(str_val, str) else 0,
            "updated_at": rec.get("updated_at"),
        })

    conn.close()

    # 8) Gerar relatorio Markdown sem dados pessoais
    lines = [
        "# Etapa 0 — Inspeção Empírica de Esquema (Rekordbox 7.2.18)",
        "",
        f"> **Gerado em:** `{datetime.now(timezone.utc).isoformat()}`  ",
        f"> **Snapshot analisado:** `{db_path.parent.name}` (apenas cópia local em modo `ReadOnly`)  ",
        f"> **Fingerprint do esquema:** `{schema_sha256}` (gravado em `schema-fingerprint-7.2.18.json`)",
        "",
        "## 1. Gate G1 — Acesso (`rbox` vs. SQLCipher bruto)",
        "",
        f"- **`rbox` (`OpenMode.ReadOnly`):** OK (`djmdKey={len(rbox_keys)}`, `djmdContent={len(rbox_contents)}`, `djmdPlaylist={len(rbox_playlists)}`, `djmdSongPlaylist={rbox_playlist_songs_count}`, `agentRegistry={len(rbox_agents)}`, `get_local_usn()={rbox_usn}`).",
        f"- **SQLCipher bruto (`mode=ro`):** OK (`cipher_version={cipher_version}`, `journal_mode={journal_mode}`).",
        f"- **`PRAGMA cipher_integrity_check`:** `{len(cipher_check)}` linhas de erro (`{'ok' if not cipher_check else cipher_check[:3]}`).",
        f"- **`PRAGMA quick_check`:** `{quick_check[0][0]}`.",
        "- **Verificação cruzada `rbox` == SQLCipher:** OK em todas as 4 tabelas principais.",
        "",
        "## 2. Tabelas `djmd*` e `agentRegistry`",
        "",
        "| Tabela | Colunas | Registos |",
        "| --- | ---: | ---: |",
    ]
    for t in tables:
        lines.append(f"| `{t}` | {len(schema_tables[t])} | {table_counts[t]:,} |")

    lines += [
        "",
        "## 3. Gate G2 — Análise Completa de `djmdKey`",
        "",
        f"Total de linhas em `djmdKey`: **{len(parsed_keys)}** (colunas: `{', '.join(key_cols)}`).",
        "",
        "### 3.1 Distribuição de tipos/vazios em `djmdContent.KeyID`",
        "",
        "| `typeof(KeyID)` | Estado | Faixas |",
        "| --- | --- | ---: |",
    ]
    for typ, state, cnt in keyid_types:
        lines.append(f"| `{typ}` | `{state}` | {cnt:,} |")

    lines += [
        "",
        "### 3.2 Todas as entradas de `djmdKey`",
        "",
        "| ID | ScaleName | Tónica | Modo | Camelot | Estilo | Classificação | Uso total | Uso local (`ServiceID=0`) | `usn` | `rb_local_usn` |",
        "| --- | --- | :---: | :---: | :---: | --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for e in parsed_keys:
        if e["parsed"]:
            t, mode, cam, style = e["parsed"]
        else:
            t, mode, cam, style = "-", "-", "-", "-"
        lines.append(
            f"| `{e['id']}` | `{e['scale_name']}` | {t} | `{mode}` | `{cam}` | {style} | **{e['classificacao']}** | "
            f"{e['count_all']:,} | {e['count_local']:,} | {e['usn']} | {e['rb_local_usn']} |"
        )

    lines += [
        "",
        "## 4. `djmdContent`: `ServiceID`, `Date Added` e `USN`",
        "",
        "### 4.1 Distribuição de `ServiceID`",
        "",
        "| `ServiceID` | Tipo | Registos |",
        "| --- | --- | ---: |",
    ]
    for sid, typ, cnt in service_dist:
        lines.append(f"| `{sid}` | `{typ}` | {cnt:,} |")

    lines += [
        "",
        "### 4.2 Colunas candidatas a *Date Added* (apenas `ServiceID = 0`)",
        "",
        "| Coluna | Não-nulos | Não-vazios | Mínimo | Máximo |",
        "| --- | ---: | ---: | --- | --- |",
    ]
    for col, nn, ne, mn, mx in date_stats:
        lines.append(f"| `{col}` | {nn:,} | {ne:,} | `{mn}` | `{mx}` |")

    lines += [
        "",
        "### 4.3 Colunas de sincronização (`USN`) em `djmdContent`",
        "",
        "| Coluna | Mínimo | Máximo | Valores distintos |",
        "| --- | ---: | ---: | ---: |",
    ]
    for col, mn, mx, dist in usn_stats:
        lines.append(f"| `{col}` | {mn} | {mx} | {dist:,} |")

    lines += [
        "",
        "## 5. `djmdPlaylist`: Tipos e Flag de Smart Playlists",
        "",
        "| `Attribute` | Tem `SmartList` XML? | Quantidade | Interpretação esperada |",
        "| ---: | :---: | ---: | --- |",
    ]
    attr_hint = {0: "Playlist normal", 1: "Pasta (Folder)", 4: "Smart Playlist"}
    for attr, has_smart, cnt in pl_dist:
        lines.append(f"| `{attr}` | `{bool(has_smart)}` | {cnt:,} | {attr_hint.get(attr, 'Outro (validar)')} |")

    lines += [
        "",
        "## 6. `agentRegistry` (sanitizado)",
        "",
        "| `registry_id` | `id_1` presente? | `int_1` | `str_1` presente? (len) | `updated_at` |",
        "| --- | :---: | ---: | --- | --- |",
    ]
    for r in ar_sanitized:
        lines.append(
            f"| `{r['registry_id']}` | `{r['has_id_1']}` | {r['int_1']} | {r['has_str_1']} ({r['str_1_len']}) | `{r['updated_at']}` |"
        )

    md_path = OUT_DIR / "schema-7.2.18.md"
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Resumo em stdout
    n_canon = sum(1 for e in parsed_keys if e["classificacao"] == "canonica")
    n_alias = sum(1 for e in parsed_keys if e["classificacao"] == "alias")
    n_unk = sum(1 for e in parsed_keys if e["classificacao"] == "nao_interpretavel")
    print(f"Relatorio gravado em: {md_path}")
    print(f"Fingerprint gravado em: {fp_path} (sha256={schema_sha256[:16]}...)")
    print(f"Gate G1: OK (rbox + SQLCipher {cipher_version}, quick_check=ok, cipher_integrity_check={len(cipher_check)} erros)")
    print(f"Gate G2: djmdKey={len(parsed_keys)} (canonicas={n_canon}, aliases={n_alias}, nao_interpretaveis={n_unk})")
    print(f"         djmdContent={table_counts['djmdContent']} (local ServiceID=0: {dict((s, c) for s, _, c in service_dist).get(0, 0)})")
    print(f"         djmdPlaylist={table_counts['djmdPlaylist']} -> distribuicao Attribute/SmartList: {pl_dist}")


if __name__ == "__main__":
    main()
