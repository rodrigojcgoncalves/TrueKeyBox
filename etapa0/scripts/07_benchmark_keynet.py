"""Etapa 0 - Script 07: Corre MusicalKeyCNN (keynet.onnx) nas mesmas 80 faixas e atualiza benchmark."""

from __future__ import annotations

import csv
import importlib
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import librosa
import numpy as np
import onnxruntime as ort
import soundfile as sf
import soxr

sys.path.insert(0, str(Path(__file__).resolve().parent))
mod05 = importlib.import_module("05_benchmark")

ROOT = Path(__file__).resolve().parents[2]
KEYNET_ONNX = ROOT / "etapa0" / "data" / "keynet.onnx"
DETAIL_CSV = ROOT / "etapa0" / "data" / "benchmark_detalhado.csv"
SUMMARY_MD = ROOT / "docs" / "etapa0" / "benchmark.md"

TARGET_SR = 44100
HOP_LENGTH = 8820
N_BINS = 105
BINS_PER_OCTAVE = 24
FMIN = 65

# Ordem oficial verificada em a1ex90/MusicalKeyCNN/dataset.py e predict_keys.py:
# 0..11 = 1A..12A (minor), 12..23 = 1B..12B (major)
KEYNET_CAMELOT = [f"{i}A" for i in range(1, 13)] + [f"{i}B" for i in range(1, 13)]


def softmax(x: np.ndarray) -> np.ndarray:
    z = x.astype(np.float64) - np.max(x)
    e = np.exp(z)
    return e / np.sum(e)


def audio_to_keynet_spec(mono_44k: np.ndarray) -> np.ndarray:
    cqt = librosa.cqt(
        mono_44k,
        sr=TARGET_SR,
        hop_length=HOP_LENGTH,
        n_bins=N_BINS,
        bins_per_octave=BINS_PER_OCTAVE,
        fmin=FMIN,
    )
    spec = np.log1p(np.abs(cqt))
    # Replica spec[:, 0:-2] de predict_keys.py (protegendo contra audio muito curto)
    if spec.shape[1] > 10:
        spec = spec[:, :-2]
    return spec[None, None, :, :].astype(np.float32)


def load_audio_44k_mono(path: Path) -> np.ndarray:
    data, sr = sf.read(str(path), dtype="float32", always_2d=True)
    mono = data.mean(axis=1)
    if sr != TARGET_SR:
        mono = soxr.resample(mono, sr, TARGET_SR, quality="HQ").astype(np.float32)
    return mono.astype(np.float32)


def self_check_keynet(sess: ort.InferenceSession) -> None:
    """Self-check sintetico: C Major -> 8B e A minor -> 8A."""
    t = np.linspace(0, 10.0, TARGET_SR * 10, endpoint=False, dtype=np.float32)

    def chord(freqs: list[float]) -> np.ndarray:
        sig = sum(np.sin(2 * np.pi * f * t) for f in freqs).astype(np.float32)
        return (sig / np.max(np.abs(sig))).astype(np.float32)

    # C major: C3, E3, G3, C4, E4, G4
    out_cmaj = sess.run(None, {"spec": audio_to_keynet_spec(chord([130.81, 164.81, 196.00, 261.63, 329.63, 392.00]))})[0][0]
    pred_cmaj = KEYNET_CAMELOT[int(np.argmax(out_cmaj))]
    assert pred_cmaj == "8B", f"KeyNet self-check C Major falhou: esperado 8B, obtido {pred_cmaj}"

    # A minor: A2, E3, A3, C4, E4, A4
    out_amin = sess.run(None, {"spec": audio_to_keynet_spec(chord([110.00, 164.81, 220.00, 261.63, 329.63, 440.00]))})[0][0]
    pred_amin = KEYNET_CAMELOT[int(np.argmax(out_amin))]
    assert pred_amin == "8A", f"KeyNet self-check A minor falhou: esperado 8A, obtido {pred_amin}"


def main() -> None:
    assert KEYNET_ONNX.is_file(), "Corre 06_export_keynet.py primeiro."
    assert DETAIL_CSV.is_file(), "Corre 05_benchmark.py primeiro."

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(KEYNET_ONNX), sess_options=sess_opts, providers=["CPUExecutionProvider"])
    self_check_keynet(sess)

    with DETAIL_CSV.open("r", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))

    errors = 0
    for idx, r in enumerate(rows, 1):
        t0 = time.perf_counter()
        try:
            mono = load_audio_44k_mono(Path(r["folder_path"]))
            spec = audio_to_keynet_spec(mono)
            logits = sess.run(None, {"spec": spec})[0][0]
            probs = softmax(logits)
            order = np.argsort(probs)[::-1]
            top3 = [(KEYNET_CAMELOT[int(i)], float(probs[int(i)])) for i in order[:3]]
            pred = top3[0][0]
            conf = top3[0][1]
            margin = top3[0][1] - top3[1][1]
            elapsed = time.perf_counter() - t0

            cmt = r["comment_key_camelot"]
            rb = r["rb_key_camelot"]
            skey = r["skey_camelot"]
            r["keynet_key"] = pred
            r["keynet_conf"] = f"{conf:.4f}"
            r["keynet_margin"] = f"{margin:.4f}"
            r["keynet_top3"] = " | ".join(f"{k} ({p:.2f})" for k, p in top3)
            r["keynet_elapsed_s"] = f"{elapsed:.3f}"
            r["skey_vs_keynet"] = mod05.mirex_relation(skey, pred)[0] if skey in mod05.CAMELOT_TO_CANON else "n/a"
            r["keynet_vs_cmt"] = mod05.mirex_relation(pred, cmt)[0] if cmt in mod05.CAMELOT_TO_CANON else "n/a"
            r["keynet_vs_rb"] = mod05.mirex_relation(pred, rb)[0] if rb in mod05.CAMELOT_TO_CANON else "n/a"
            r["keynet_error"] = ""
        except Exception as exc:
            errors += 1
            r["keynet_key"] = ""
            r["keynet_conf"] = ""
            r["keynet_margin"] = ""
            r["keynet_top3"] = ""
            r["keynet_elapsed_s"] = f"{time.perf_counter() - t0:.3f}"
            r["skey_vs_keynet"] = ""
            r["keynet_vs_cmt"] = ""
            r["keynet_vs_rb"] = ""
            r["keynet_error"] = f"{type(exc).__name__}: {exc}"
        if idx % 10 == 0 or idx == len(rows):
            print(f"  [{idx}/{len(rows)}] processadas (erros={errors})")

    # Regravar CSV privado com as colunas novas
    fieldnames = list(rows[0].keys())
    with DETAIL_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames)
        w.writeheader()
        w.writerows(rows)

    # Metricas agregadas
    ok = [r for r in rows if r["keynet_key"] in mod05.CAMELOT_TO_CANON]
    times = [float(r["keynet_elapsed_s"]) for r in ok]
    avg_t, med_t = float(np.mean(times)), float(np.median(times))

    def fmt_row(grp_lbl: str, cmp_lbl: str, ev: dict) -> str:
        c = ev["counts"]
        return (
            f"| `{grp_lbl}` | {cmp_lbl} | {ev['n']} | **{ev['exact_pct']:.1f}%** | **{ev['mirex_pct']:.1f}%** | "
            f"{c.get('exact', 0)} | {c.get('fifth', 0)} | {c.get('relative', 0)} | {c.get('parallel', 0)} | {c.get('other', 0)} |"
        )

    ev_sk_kn = mod05.eval_pair(ok, "skey_camelot", "keynet_key")
    ev_kn_cmt = mod05.eval_pair(ok, "keynet_key", "comment_key_camelot")
    ev_kn_rb = mod05.eval_pair(ok, "keynet_key", "rb_key_camelot")

    # Consenso S-KEY == KeyNet
    agree_rows = [r for r in ok if r["skey_camelot"] == r["keynet_key"]]
    ev_agree_cmt = mod05.eval_pair(agree_rows, "keynet_key", "comment_key_camelot")

    # Vies para 1A em schranz e no total
    schranz = [r for r in ok if r["group"] == "schranz"]
    def top3_keys(sub: list[dict], col: str) -> str:
        cnt = Counter(r[col] for r in sub if r[col])
        n = sum(cnt.values()) or 1
        return ", ".join(f"`{k}`: {v} ({100*v/n:.1f}%)" for k, v in cnt.most_common(4))

    def count_1a(sub: list[dict], col: str) -> str:
        vals = [r[col] for r in sub if r[col]]
        n = len(vals) or 1
        c1 = sum(1 for v in vals if v == "1A")
        return f"{c1}/{n} ({100*c1/n:.1f}%)"

    # Calibracao e distribuicao de confianca do KeyNet
    bins = [(0.90, 1.01, "≥ 0.90"), (0.75, 0.90, "0.75 – 0.90"), (0.50, 0.75, "0.50 – 0.75"), (0.0, 0.50, "< 0.50")]
    cal_lines = []
    for lo, hi, lbl in bins:
        sub = [r for r in ok if lo <= float(r["keynet_conf"]) < hi]
        e_cmt = mod05.eval_pair(sub, "keynet_key", "comment_key_camelot")
        e_sk = mod05.eval_pair(sub, "keynet_key", "skey_camelot")
        cal_lines.append(
            f"| `{lbl}` | {len(sub)} ({100*len(sub)/len(ok):.1f}%) | {e_cmt['exact_pct']:.1f}% ({e_cmt['mirex_pct']:.1f}%) | {e_sk['exact_pct']:.1f}% ({e_sk['mirex_pct']:.1f}%) |"
        )

    section = [
        "## 5. Comparação com `MusicalKeyCNN` (`keynet.onnx`, mesmas 80 faixas)",
        "",
        f"> **Executado em:** `{datetime.now(timezone.utc).isoformat()}`  ",
        "> **Origem:** `a1ex90/MusicalKeyCNN` (`checkpoints/keynet.pt`, repo MIT; treino em GiantSteps-MTG — confirmar licença de redistribuição dos pesos antes de incluir em release).  ",
        "> **Pré-processamento:** 44.1 kHz mono → `librosa.cqt(hop=8820, n_bins=105, bpo=24, fmin=65 Hz)` → `log1p(|cqt|)[:, :-2]`. Ordem `0..11=1A..12A`, `12..23=1B..12B` validada por *self-check* sintético (`C Major → 8B`, `A minor → 8A`).",
        "",
        f"- **Analisadas OK:** {len(ok)}/{len(rows)} (erros={errors}) | **Tempo médio (decode + CQT + ONNX, 4 threads):** `{avg_t:.3f} s` (mediana `{med_t:.3f} s`)",
        "",
        "### 5.1 Concordância Global e por Grupo",
        "",
        "| Grupo | Comparação | N | Exata (%) | MIREX (%) | Exata | 5ª | Relativa | Paralela | Outros |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        fmt_row("TOTAL", "**S-KEY vs MusicalKeyCNN**", ev_sk_kn),
        fmt_row("TOTAL", "MusicalKeyCNN vs Comentários (KeyFinder)", ev_kn_cmt),
        fmt_row("TOTAL", "MusicalKeyCNN vs Rekordbox", ev_kn_rb),
    ]
    for g in ("acid", "schranz", "rb_vs_keyfinder"):
        sub = [r for r in ok if r["group"] == g]
        section.append(fmt_row(g, "S-KEY vs MusicalKeyCNN", mod05.eval_pair(sub, "skey_camelot", "keynet_key")))
        section.append(fmt_row(g, "MusicalKeyCNN vs Comentários (KeyFinder)", mod05.eval_pair(sub, "keynet_key", "comment_key_camelot")))
        if g == "rb_vs_keyfinder":
            section.append(fmt_row(g, "MusicalKeyCNN vs Rekordbox", mod05.eval_pair(sub, "keynet_key", "rb_key_camelot")))

    section += [
        "",
        f"- **Quando `S-KEY == MusicalKeyCNN` ({len(agree_rows)}/{len(ok)} faixas, {100*len(agree_rows)/len(ok):.1f}%):** concordância com KeyFinder = **{ev_agree_cmt['exact_pct']:.1f}% exata / {ev_agree_cmt['mirex_pct']:.1f}% MIREX** (`N={ev_agree_cmt['n']}`).",
        "",
        "### 5.2 Diagnóstico do viés para `1A` (`G#m`)",
        "",
        "| Fonte | `1A` em `schranz` | `1A` no TOTAL | Top-4 tonalidades em `schranz` |",
        "| --- | :---: | :---: | --- |",
        f"| **Comentários (KeyFinder)** | {count_1a(schranz, 'comment_key_camelot')} | {count_1a(ok, 'comment_key_camelot')} | {top3_keys(schranz, 'comment_key_camelot')} |",
        f"| **S-KEY (`skey.onnx`)** | {count_1a(schranz, 'skey_camelot')} | {count_1a(ok, 'skey_camelot')} | {top3_keys(schranz, 'skey_camelot')} |",
        f"| **MusicalKeyCNN (`keynet.onnx`)** | {count_1a(schranz, 'keynet_key')} | {count_1a(ok, 'keynet_key')} | {top3_keys(schranz, 'keynet_key')} |",
        "",
        "### 5.3 Distribuição e calibração da confiança (`MusicalKeyCNN`)",
        "",
        "| Confiança (softmax) | Faixas (% amostra) | vs KeyFinder: Exata (MIREX) | vs S-KEY: Exata (MIREX) |",
        "| --- | ---: | ---: | ---: |",
        *cal_lines,
    ]

    existing = SUMMARY_MD.read_text(encoding="utf-8")
    marker = "\n## 5. Comparação com `MusicalKeyCNN`"
    if marker in existing:
        existing = existing.split(marker)[0]
    SUMMARY_MD.write_text(existing.rstrip() + "\n\n" + "\n".join(section) + "\n", encoding="utf-8")

    print(f"\nCSV atualizado: {DETAIL_CSV}")
    print(f"Benchmark atualizado: {SUMMARY_MD}")
    print(f"S-KEY vs KeyNet (TOTAL, N={ev_sk_kn['n']}): Exata={ev_sk_kn['exact_pct']:.1f}% | MIREX={ev_sk_kn['mirex_pct']:.1f}%")
    print(f"KeyNet vs KeyFinder (TOTAL, N={ev_kn_cmt['n']}): Exata={ev_kn_cmt['exact_pct']:.1f}% | MIREX={ev_kn_cmt['mirex_pct']:.1f}%")
    print(f"1A em schranz -> KeyFinder={count_1a(schranz, 'comment_key_camelot')} | S-KEY={count_1a(schranz, 'skey_camelot')} | KeyNet={count_1a(schranz, 'keynet_key')}")
    print(f"Tempo medio KeyNet: {avg_t:.3f}s (mediana {med_t:.3f}s)")


if __name__ == "__main__":
    main()
