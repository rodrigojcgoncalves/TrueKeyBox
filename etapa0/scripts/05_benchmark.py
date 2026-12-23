"""Etapa 0 - Script 05: Benchmark S-KEY (ONNX) vs Rekordbox vs Comentarios/KeyFinder (Gate G5)."""

from __future__ import annotations

import csv
import hashlib
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf
import soxr

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "models" / "skey.onnx"
CHECKSUM_PATH = ROOT / "models" / "checksums.sha256"
DATASET_CSV = ROOT / "etapa0" / "data" / "dataset_benchmark.csv"
DETAIL_CSV = ROOT / "etapa0" / "data" / "benchmark_detalhado.csv"
SUMMARY_MD = ROOT / "docs" / "etapa0" / "benchmark.md"

TARGET_SR = 22050

# Ordem oficial confirmada em deezer/skey (skey/key_detection.py @ 918b83d2) e musetric/skey-onnx/config.json
SKEY_KEY_MAP: list[tuple[str, int, str, str]] = [
    # (label, tonica C=0..11, modo 'M'|'m', camelot)
    ("A Major", 9, "M", "11B"),
    ("Bb Major", 10, "M", "6B"),
    ("B Major", 11, "M", "1B"),
    ("C Major", 0, "M", "8B"),
    ("C# Major", 1, "M", "3B"),
    ("D Major", 2, "M", "10B"),
    ("D# Major", 3, "M", "5B"),
    ("E Major", 4, "M", "12B"),
    ("F Major", 5, "M", "7B"),
    ("F# Major", 6, "M", "2B"),
    ("G Major", 7, "M", "9B"),
    ("G# Major", 8, "M", "4B"),
    ("B minor", 11, "m", "10A"),
    ("C minor", 0, "m", "5A"),
    ("C# minor", 1, "m", "12A"),
    ("D minor", 2, "m", "7A"),
    ("D# minor", 3, "m", "2A"),
    ("E minor", 4, "m", "9A"),
    ("F minor", 5, "m", "4A"),
    ("F# minor", 6, "m", "11A"),
    ("G minor", 7, "m", "6A"),
    ("G# minor", 8, "m", "1A"),
    ("A minor", 9, "m", "8A"),
    ("Bb minor", 10, "m", "3A"),
]
CAMELOT_TO_CANON = {cam: (t, m) for _, t, m, cam in SKEY_KEY_MAP}


def verify_model_checksum() -> str:
    expected = CHECKSUM_PATH.read_text(encoding="utf-8").strip().split()[0].lower()
    actual = hashlib.sha256(MODEL_PATH.read_bytes()).hexdigest().lower()
    assert actual == expected, f"SHA-256 invalido para skey.onnx: {actual} != {expected}"
    return actual


def recover_first_softmax(probs_double: np.ndarray) -> np.ndarray:
    """Desfaz o 2o softmax documentado em musetric/skey-onnx (probs = softmax(p), sum(p) = 1)."""
    lp = np.log(np.clip(probs_double.astype(np.float64), 1e-12, 1.0))
    p = lp + (1.0 - lp.sum()) / 24.0
    p = np.clip(p, 0.0, 1.0)
    return p / p.sum()


def self_check_class_order(sess: ort.InferenceSession) -> None:
    """Self-check sintetico: gera acordes puros (C Major e A minor) para validar ordem das 24 classes."""
    t = np.linspace(0, 8.0, TARGET_SR * 8, endpoint=False, dtype=np.float32)

    def chord(freqs: list[float]) -> np.ndarray:
        sig = sum(np.sin(2 * np.pi * f * t) for f in freqs).astype(np.float32)
        return (sig / np.max(np.abs(sig)))[None, :]

    # C major: C3, E3, G3, C4, E4, G4
    out_cmaj = sess.run(None, {"audio": chord([130.81, 164.81, 196.00, 261.63, 329.63, 392.00])})[0]
    p_cmaj = recover_first_softmax(out_cmaj)
    assert SKEY_KEY_MAP[int(np.argmax(out_cmaj))][3] == "8B", f"Esperado 8B (C Major), obtido {SKEY_KEY_MAP[int(np.argmax(out_cmaj))]}"
    assert int(np.argmax(p_cmaj)) == int(np.argmax(out_cmaj))

    # A minor: A2, E3, A3, C4, E4, A4
    out_amin = sess.run(None, {"audio": chord([110.00, 164.81, 220.00, 261.63, 329.63, 440.00])})[0]
    assert SKEY_KEY_MAP[int(np.argmax(out_amin))][3] == "8A", f"Esperado 8A (A minor), obtido {SKEY_KEY_MAP[int(np.argmax(out_amin))]}"


def load_audio_22k_mono(path: Path) -> np.ndarray:
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    mono = data.mean(axis=1)
    if sr != TARGET_SR:
        mono = soxr.resample(mono, sr, TARGET_SR, quality="HQ").astype(np.float32)
    peak = float(np.max(np.abs(mono))) if mono.size else 0.0
    if peak == 0.0:
        raise ValueError("Audio silencioso ou vazio")
    return (mono / peak).astype(np.float32)


def mirex_relation(pred_cam: str, ref_cam: str) -> tuple[str, float]:
    """Classifica relacao harmonica e devolve (relacao, peso MIREX)."""
    pt, pm = CAMELOT_TO_CANON[pred_cam]
    rt, rm = CAMELOT_TO_CANON[ref_cam]
    if pt == rt and pm == rm:
        return "exact", 1.0
    if pm == rm and (pt - rt) % 12 in (5, 7):
        return "fifth", 0.5
    if pm != rm and ((rm == "M" and (rt - pt) % 12 == 3) or (rm == "m" and (pt - rt) % 12 == 3)):
        return "relative", 0.3
    if pt == rt and pm != rm:
        return "parallel", 0.2
    return "other", 0.0


def eval_pair(rows: list[dict], pred_col: str, ref_col: str) -> dict:
    valid = [r for r in rows if r[pred_col] in CAMELOT_TO_CANON and r[ref_col] in CAMELOT_TO_CANON]
    counts: Counter[str] = Counter()
    score = 0.0
    for r in valid:
        rel, w = mirex_relation(r[pred_col], r[ref_col])
        counts[rel] += 1
        score += w
    n = len(valid)
    return {
        "n": n,
        "exact_pct": (100.0 * counts["exact"] / n) if n else 0.0,
        "mirex_pct": (100.0 * score / n) if n else 0.0,
        "counts": dict(counts),
    }


def main() -> None:
    model_sha = verify_model_checksum()
    assert DATASET_CSV.is_file(), "Corre 04_dataset.py primeiro."

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(MODEL_PATH), sess_options=sess_opts, providers=["CPUExecutionProvider"])
    self_check_class_order(sess)

    with DATASET_CSV.open("r", encoding="utf-8", newline="") as f:
        dataset = list(csv.DictReader(f))

    results: list[dict] = []
    errors: list[tuple[str, str]] = []

    for idx, row in enumerate(dataset, 1):
        audio_path = Path(row["folder_path"])
        t0 = time.perf_counter()
        try:
            if not audio_path.is_file():
                raise FileNotFoundError("Ficheiro nao encontrado no disco")
            audio = load_audio_22k_mono(audio_path)
            duration_s = len(audio) / TARGET_SR
            probs_raw = sess.run(None, {"audio": audio[None, :]})[0]
            probs_cal = recover_first_softmax(probs_raw)
            order = np.argsort(probs_cal)[::-1]
            top3 = [(SKEY_KEY_MAP[int(i)][3], float(probs_cal[int(i)])) for i in order[:3]]
            pred_cam = top3[0][0]
            conf = top3[0][1]
            margin = top3[0][1] - top3[1][1]
            elapsed = time.perf_counter() - t0

            cmt = row["comment_key_camelot"]
            rb = row["rb_key_camelot"]
            rel_skey_cmt, w_skey_cmt = mirex_relation(pred_cam, cmt) if cmt in CAMELOT_TO_CANON else ("n/a", -1.0)
            rel_rb_cmt, w_rb_cmt = mirex_relation(rb, cmt) if (rb in CAMELOT_TO_CANON and cmt in CAMELOT_TO_CANON) else ("n/a", -1.0)
            rel_skey_rb, _ = mirex_relation(pred_cam, rb) if rb in CAMELOT_TO_CANON else ("n/a", -1.0)

            results.append({
                **row,
                "status": "ok",
                "duration_s": f"{duration_s:.1f}",
                "elapsed_s": f"{elapsed:.3f}",
                "skey_camelot": pred_cam,
                "skey_conf": f"{conf:.4f}",
                "skey_margin": f"{margin:.4f}",
                "skey_top3": " | ".join(f"{k} ({p:.2f})" for k, p in top3),
                "skey_vs_cmt": rel_skey_cmt,
                "skey_vs_cmt_w": f"{w_skey_cmt:.1f}" if w_skey_cmt >= 0 else "",
                "rb_vs_cmt": rel_rb_cmt,
                "rb_vs_cmt_w": f"{w_rb_cmt:.1f}" if w_rb_cmt >= 0 else "",
                "skey_vs_rb": rel_skey_rb,
                "needs_manual_review": "YES" if (cmt and pred_cam != cmt) else "NO",
                "error": "",
            })
        except Exception as exc:
            elapsed = time.perf_counter() - t0
            errors.append((row["content_id"], f"{type(exc).__name__}: {exc}"))
            results.append({
                **row,
                "status": "error",
                "duration_s": "",
                "elapsed_s": f"{elapsed:.3f}",
                "skey_camelot": "",
                "skey_conf": "",
                "skey_margin": "",
                "skey_top3": "",
                "skey_vs_cmt": "",
                "skey_vs_cmt_w": "",
                "rb_vs_cmt": "",
                "rb_vs_cmt_w": "",
                "skey_vs_rb": "",
                "needs_manual_review": "",
                "error": f"{type(exc).__name__}: {exc}",
            })
        if idx % 10 == 0 or idx == len(dataset):
            print(f"  [{idx}/{len(dataset)}] processadas (erros={len(errors)})")

    # 1) CSV privado detalhado
    out_fields = list(results[0].keys())
    with DETAIL_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=out_fields)
        w.writeheader()
        w.writerows(results)

    # 2) Resumo agregado (sem titulos nem caminhos pessoais)
    ok_rows = [r for r in results if r["status"] == "ok"]
    times = [float(r["elapsed_s"]) for r in ok_rows]
    avg_time = float(np.mean(times)) if times else 0.0
    p50_time = float(np.median(times)) if times else 0.0
    ext_counts = Counter(r["ext"] for r in ok_rows)

    all_skey_cmt = eval_pair(ok_rows, "skey_camelot", "comment_key_camelot")
    all_rb_cmt = eval_pair(ok_rows, "rb_key_camelot", "comment_key_camelot")
    all_skey_rb = eval_pair(ok_rows, "skey_camelot", "rb_key_camelot")

    groups = ["acid", "schranz", "rb_vs_keyfinder"]
    # Calibracao de confianca (S-KEY vs Comentarios/KeyFinder)
    bins = [(0.90, 1.01, "≥ 0.90"), (0.75, 0.90, "0.75 – 0.90"), (0.50, 0.75, "0.50 – 0.75"), (0.0, 0.50, "< 0.50")]
    cal_rows = []
    for lo, hi, label in bins:
        sub = [
            r for r in ok_rows
            if r["comment_key_camelot"] in CAMELOT_TO_CANON and lo <= float(r["skey_conf"]) < hi
        ]
        ev = eval_pair(sub, "skey_camelot", "comment_key_camelot")
        cal_rows.append((label, ev["n"], ev["exact_pct"], ev["mirex_pct"]))

    # Cobertura e precisao acumulada por limiar de confianca
    thresholds = [0.50, 0.65, 0.75, 0.85, 0.90, 0.95]
    ref_ok = [r for r in ok_rows if r["comment_key_camelot"] in CAMELOT_TO_CANON]
    thr_rows = []
    for th in thresholds:
        sub = [r for r in ref_ok if float(r["skey_conf"]) >= th]
        ev = eval_pair(sub, "skey_camelot", "comment_key_camelot")
        cov = (100.0 * ev["n"] / len(ref_ok)) if ref_ok else 0.0
        thr_rows.append((th, ev["n"], cov, ev["exact_pct"], ev["mirex_pct"]))

    lines = [
        "# Etapa 0 — Benchmark de Precisão S-KEY (Gate G5)",
        "",
        f"> **Gerado em:** `{datetime.now(timezone.utc).isoformat()}`  ",
        f"> **Modelo:** `models/skey.onnx` (`musetric/skey-onnx`, MIT, `sha256={model_sha[:16]}...`)  ",
        f"> **Ordem das 24 classes:** confirmada 1-para-1 contra `deezer/skey/skey/key_detection.py` (`918b83d2`) e validada por self-check sintético (`C Major → 8B`, `A minor → 8A`).  ",
        "> **Nota metodológica:** A confiança abaixo usa a probabilidade *pré-2.º softmax* recuperada algebricamente (`p = ln(probs) + (1 - sum(ln(probs)))/24`, soma=1.0), desfazendo o duplo softmax do export ONNX sem alterar o `argmax`.  ",
        "> **Privacidade:** Relatório agregado sem títulos nem caminhos pessoais. O detalhe por faixa está em `etapa0/data/benchmark_detalhado.csv` (ignorado pelo Git).",
        "",
        "## 1. Resumo da Amostra e Velocidade",
        "",
        f"- **Total selecionadas:** {len(dataset)} | **Analisadas OK:** {len(ok_rows)} | **Erros:** {len(errors)}",
        f"- **Formatos analisados:** `{dict(ext_counts)}`",
        f"- **Tempo médio por faixa (CPU, 4 threads):** `{avg_time:.3f} s` (mediana `{p50_time:.3f} s`)",
        "",
        "## 2. Concordância Global e por Grupo",
        "",
        "> **Atenção:** Nas playlists `acid` e `schranz`, o utilizador já tinha copiado manualmente as keys do KeyFinder para o campo Key do Rekordbox (`RB == Comentários` é ~100% artificialmente). Por isso foi incluído o grupo `rb_vs_keyfinder` (20 faixas da biblioteca onde Rekordbox e Comentários ainda divergem).",
        "",
        "| Grupo | Comparação | N | Exata (%) | MIREX (%) | Exata | 5ª | Relativa | Paralela | Outros |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    def fmt_row(grp_lbl: str, cmp_lbl: str, ev: dict) -> str:
        c = ev["counts"]
        return (
            f"| `{grp_lbl}` | {cmp_lbl} | {ev['n']} | **{ev['exact_pct']:.1f}%** | **{ev['mirex_pct']:.1f}%** | "
            f"{c.get('exact', 0)} | {c.get('fifth', 0)} | {c.get('relative', 0)} | {c.get('parallel', 0)} | {c.get('other', 0)} |"
        )

    lines.append(fmt_row("TOTAL", "S-KEY vs Comentários (KeyFinder)", all_skey_cmt))
    lines.append(fmt_row("TOTAL", "Rekordbox vs Comentários (KeyFinder)", all_rb_cmt))
    lines.append(fmt_row("TOTAL", "S-KEY vs Rekordbox", all_skey_rb))
    for g in groups:
        sub = [r for r in ok_rows if r["group"] == g]
        lines.append(fmt_row(g, "S-KEY vs Comentários (KeyFinder)", eval_pair(sub, "skey_camelot", "comment_key_camelot")))
        lines.append(fmt_row(g, "Rekordbox vs Comentários (KeyFinder)", eval_pair(sub, "rb_key_camelot", "comment_key_camelot")))
        if g == "rb_vs_keyfinder":
            lines.append(fmt_row(g, "S-KEY vs Rekordbox", eval_pair(sub, "skey_camelot", "rb_key_camelot")))

    lines += [
        "",
        "## 3. Calibração da Confiança (`S-KEY` vs Comentários/KeyFinder)",
        "",
        "### 3.1 Por faixa de confiança",
        "",
        "| Confiança (pré-2.º softmax) | N | Concordância Exata (%) | MIREX (%) |",
        "| --- | ---: | ---: | ---: |",
    ]
    for lbl, n, ex, mx in cal_rows:
        lines.append(f"| `{lbl}` | {n} | {ex:.1f}% | {mx:.1f}% |")

    lines += [
        "",
        "### 3.2 Cobertura e precisão acumulada por limiar (`conf >= limiar`)",
        "",
        "| Limiar | Faixas (N) | Cobertura (%) | Concordância Exata (%) | MIREX (%) |",
        "| ---: | ---: | ---: | ---: | ---: |",
    ]
    for th, n, cov, ex, mx in thr_rows:
        lines.append(f"| `≥ {th:.2f}` | {n} | {cov:.1f}% | **{ex:.1f}%** | **{mx:.1f}%** |")

    if errors:
        lines += ["", "## 4. Erros de Leitura/Inferência", ""]
        err_types = Counter(msg.split(":")[0] for _, msg in errors)
        for et, cnt in err_types.items():
            lines.append(f"- `{et}`: {cnt} faixa(s)")

    SUMMARY_MD.parent.mkdir(parents=True, exist_ok=True)
    SUMMARY_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"\nCSV detalhado gravado em: {DETAIL_CSV}")
    print(f"Resumo agregado gravado em: {SUMMARY_MD}")
    print(f"S-KEY vs KeyFinder (TOTAL, N={all_skey_cmt['n']}): Exata={all_skey_cmt['exact_pct']:.1f}% | MIREX={all_skey_cmt['mirex_pct']:.1f}% | {all_skey_cmt['counts']}")
    print(f"RB    vs KeyFinder (TOTAL, N={all_rb_cmt['n']}): Exata={all_rb_cmt['exact_pct']:.1f}% | MIREX={all_rb_cmt['mirex_pct']:.1f}%")
    print(f"Tempo medio por faixa: {avg_time:.3f}s (mediana {p50_time:.3f}s) | erros={len(errors)}")


if __name__ == "__main__":
    main()
