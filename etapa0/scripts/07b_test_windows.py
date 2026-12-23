"""Etapa 0 - Script 07b: Teste de segmentacao em janelas de 30s (passo 15s) com skey.onnx."""

from __future__ import annotations

import csv
import importlib
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort

sys.path.insert(0, str(Path(__file__).resolve().parent))
m5 = importlib.import_module("05_benchmark")

ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "models" / "skey.onnx"
DETAIL_CSV = ROOT / "etapa0" / "data" / "benchmark_detalhado.csv"

SR = m5.TARGET_SR
WIN_SAMPLES = 30 * SR
STEP_SAMPLES = 15 * SR

REF_TRACKS: list[tuple[str, str, Path]] = []  # Configure local test tracks privately; never commit personal paths


def probs_to_pred(p: np.ndarray) -> tuple[str, float]:
    idx = int(np.argmax(p))
    return m5.SKEY_KEY_MAP[idx][3], float(p[idx])


def fmt_mmss(sec: float) -> str:
    m, s = divmod(int(round(sec)), 60)
    return f"{m:02d}:{s:02d}"


def analyze_track(sess: ort.InferenceSession, path: Path) -> dict:
    t_load0 = time.perf_counter()
    audio = m5.load_audio_22k_mono(path)
    t_load = time.perf_counter() - t_load0

    # Modo 1: faixa inteira
    t1_0 = time.perf_counter()
    p_full = m5.recover_first_softmax(sess.run(None, {"audio": audio[None, :]})[0])
    t_full = t_load + (time.perf_counter() - t1_0)

    # Janelas de 30s (passo 15s) apos descartar primeiros e ultimos 10%
    t2_0 = time.perf_counter()
    n = len(audio)
    lo, hi = int(0.10 * n), int(0.90 * n)
    starts = list(range(lo, max(lo + 1, hi - WIN_SAMPLES + 1), STEP_SAMPLES))
    if not starts or (hi - lo) < WIN_SAMPLES:
        starts = [lo]

    win_results: list[tuple[float, np.ndarray, float, float]] = []
    for st in starts:
        seg = audio[st : min(st + WIN_SAMPLES, hi)]
        if len(seg) < 5 * SR:
            continue
        peak = float(np.max(np.abs(seg)))
        if peak == 0.0:
            continue
        seg_norm = (seg / peak).astype(np.float32)
        p_w = m5.recover_first_softmax(sess.run(None, {"audio": seg_norm[None, :]})[0])
        win_results.append((float(np.max(p_w)), p_w, st / SR, (st + len(seg)) / SR))

    assert win_results, f"Nenhuma janela valida para {path.name}"
    t_win = t_load + (time.perf_counter() - t2_0)

    # Modo 2: media ponderada pelo max-prob de cada janela
    weights = np.array([w[0] for w in win_results], dtype=np.float64)
    p_weighted = sum(w * r[1] for w, r in zip(weights, win_results)) / weights.sum()
    p_weighted /= p_weighted.sum()

    # Modo 3: media das top-3 janelas mais confiantes
    top_wins = sorted(win_results, key=lambda r: r[0], reverse=True)
    top3 = top_wins[:3]
    p_top3 = np.mean([r[1] for r in top3], axis=0)
    p_top3 /= p_top3.sum()

    assert abs(float(p_full.sum()) - 1.0) < 1e-5
    assert abs(float(p_weighted.sum()) - 1.0) < 1e-5
    assert abs(float(p_top3.sum()) - 1.0) < 1e-5

    best_w = top_wins[0]
    best_k, best_c = probs_to_pred(best_w[1])
    return {
        "n_windows": len(win_results),
        "full": probs_to_pred(p_full),
        "weighted": probs_to_pred(p_weighted),
        "top3": probs_to_pred(p_top3),
        "best_win": (best_k, best_c, best_w[2], best_w[3]),
        "t_full": t_full,
        "t_win": t_win,
    }


def main() -> None:
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(MODEL_PATH), sess_options=opts, providers=["CPUExecutionProvider"])

    print("=== 1. FAIXAS DE REFERENCIA ===")
    for name, ref_key, path in REF_TRACKS:
        res = analyze_track(sess, path)
        bk, bc, bs, be = res["best_win"]
        print(
            f"{name} (ref={ref_key}, {res['n_windows']} janelas):\n"
            f"  [1] Inteira : {res['full'][0]} (conf={res['full'][1]:.4f}, {res['t_full']:.2f}s)\n"
            f"  [2] Ponder. : {res['weighted'][0]} (conf={res['weighted'][1]:.4f}, {res['t_win']:.2f}s)\n"
            f"  [3] Top-3   : {res['top3'][0]} (conf={res['top3'][1]:.4f}, {res['t_win']:.2f}s)\n"
            f"  Melhor janela 30s: {fmt_mmss(bs)}-{fmt_mmss(be)} -> {bk} (conf={bc:.4f})"
        )

    with DETAIL_CSV.open("r", encoding="utf-8", newline="") as f:
        all_rows = list(csv.DictReader(f))

    schranz_20 = [r for r in all_rows if r["group"] == "schranz"][:20]
    acid_10 = [r for r in all_rows if r["group"] == "acid"][:10]
    sample = schranz_20 + acid_10
    assert len(sample) == 30, f"Amostra esperada=30, obtida={len(sample)}"

    print("\n=== 2. AMOSTRA DE 30 FAIXAS (20 schranz + 10 acid) ===")
    mode_rows: dict[str, list[dict]] = {"full": [], "weighted": [], "top3": []}
    for i, r in enumerate(sample, 1):
        res = analyze_track(sess, Path(r["folder_path"]))
        for mode in ("full", "weighted", "top3"):
            k, c = res[mode]
            mode_rows[mode].append({
                "group": r["group"],
                "pred": k,
                "conf": c,
                "keynet": r["keynet_key"],
                "t": res["t_full"] if mode == "full" else res["t_win"],
            })
        if i % 10 == 0:
            print(f"  [{i}/30] processadas")

    for mode, label in (("full", "1. Faixa inteira"), ("weighted", "2. Media ponderada"), ("top3", "3. Top-3 janelas")):
        rows = mode_rows[mode]
        ev_all = m5.eval_pair(rows, "pred", "keynet")
        ev_sch = m5.eval_pair([x for x in rows if x["group"] == "schranz"], "pred", "keynet")
        ev_acd = m5.eval_pair([x for x in rows if x["group"] == "acid"], "pred", "keynet")
        mean_conf = float(np.mean([x["conf"] for x in rows]))
        pct_50 = 100.0 * sum(1 for x in rows if x["conf"] >= 0.50) / len(rows)
        mean_t = float(np.mean([x["t"] for x in rows]))
        print(
            f"{label:<20} | conf_med={mean_conf:.3f} | >=0.50={pct_50:5.1f}% | "
            f"vs KeyNet TOTAL: Ex={ev_all['exact_pct']:5.1f}% MIREX={ev_all['mirex_pct']:5.1f}% "
            f"(schranz Ex={ev_sch['exact_pct']:5.1f}%, acid Ex={ev_acd['exact_pct']:5.1f}%) | "
            f"tempo={mean_t:.3f}s/faixa"
        )


if __name__ == "__main__":
    main()
