"""Etapa 0 - Script 06: Exporta KeyNet (a1ex90/MusicalKeyCNN) de PyTorch para ONNX e valida paridade."""

from __future__ import annotations

import hashlib
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
import torch.nn as nn

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "etapa0" / "data"
PT_PATH = DATA_DIR / "keynet.pt"
ONNX_PATH = DATA_DIR / "keynet.onnx"
PT_URL = "https://raw.githubusercontent.com/a1ex90/MusicalKeyCNN/main/checkpoints/keynet.pt"


class BasicConv2d(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, kernel_size: int):
        super().__init__()
        self.conv = nn.Conv2d(in_channels, out_channels, kernel_size, padding="same", bias=False)
        self.bn = nn.BatchNorm2d(out_channels)
        self.elu = nn.ELU(inplace=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.elu(self.bn(self.conv(x)))


class KeyNet(nn.Module):
    """Arquitetura verbatim de a1ex90/MusicalKeyCNN/model.py (Korzeniowski & Widmer, 2018)."""

    def __init__(self, num_classes: int = 24, in_channels: int = 1, Nf: int = 20, p: float = 0.5):
        super().__init__()
        self.conv1 = BasicConv2d(in_channels, Nf, 5)
        self.conv2 = BasicConv2d(Nf, Nf, 3)
        self.pool1 = nn.MaxPool2d(2)
        self.dropout1 = nn.Dropout2d(p=p)

        self.conv3 = BasicConv2d(Nf, 2 * Nf, 3)
        self.conv4 = BasicConv2d(2 * Nf, 2 * Nf, 3)
        self.pool2 = nn.MaxPool2d(2)
        self.dropout2 = nn.Dropout2d(p=p)

        self.conv5 = BasicConv2d(2 * Nf, 4 * Nf, 3)
        self.conv6 = BasicConv2d(4 * Nf, 4 * Nf, 3)
        self.pool3 = nn.MaxPool2d(2)
        self.dropout3 = nn.Dropout2d(p=p)

        self.conv7 = BasicConv2d(4 * Nf, 8 * Nf, 3)
        self.dropout4 = nn.Dropout2d(p=p)
        self.conv8 = BasicConv2d(8 * Nf, 8 * Nf, 3)
        self.dropout5 = nn.Dropout2d(p=p)

        self.conv9 = BasicConv2d(8 * Nf, num_classes, 1)
        self.global_avgpool = nn.AdaptiveAvgPool2d((1, 1))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.dropout1(self.pool1(self.conv2(self.conv1(x))))
        x = self.dropout2(self.pool2(self.conv4(self.conv3(x))))
        x = self.dropout3(self.pool3(self.conv6(self.conv5(x))))
        x = self.dropout4(self.conv7(x))
        x = self.dropout5(self.conv8(x))
        x = self.conv9(x)
        x = self.global_avgpool(x)
        return torch.flatten(x, 1)


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not PT_PATH.is_file():
        print(f"A descarregar {PT_URL} ...")
        urllib.request.urlretrieve(PT_URL, PT_PATH)

    model = KeyNet(num_classes=24, in_channels=1, Nf=20)
    state = torch.load(PT_PATH, map_location="cpu", weights_only=True)
    model.load_state_dict(state)
    model.eval()

    dummy = torch.randn(1, 1, 105, 100, dtype=torch.float32)
    torch.onnx.export(
        model,
        (dummy,),
        str(ONNX_PATH),
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=["spec"],
        output_names=["logits"],
        dynamic_axes={"spec": {0: "batch", 3: "time"}, "logits": {0: "batch"}},
        dynamo=False,
    )

    # Validacao de paridade numerica PyTorch vs ONNX Runtime para varios comprimentos temporais
    sess = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(42)
    max_diff_all = 0.0
    for t_frames in (50, 100, 350):
        x_np = rng.uniform(0.0, 3.0, size=(1, 1, 105, t_frames)).astype(np.float32)
        with torch.no_grad():
            pt_out = model(torch.from_numpy(x_np)).numpy()
        ort_out = sess.run(None, {"spec": x_np})[0]
        diff = float(np.max(np.abs(pt_out - ort_out)))
        max_diff_all = max(max_diff_all, diff)
        assert diff < 1e-4, f"Paridade falhou para T={t_frames}: max_abs_diff={diff}"
        assert int(np.argmax(pt_out)) == int(np.argmax(ort_out)), f"Argmax divergiu para T={t_frames}"

    sha = hashlib.sha256(ONNX_PATH.read_bytes()).hexdigest()
    print(f"Exportado com sucesso: {ONNX_PATH} ({ONNX_PATH.stat().st_size:,} bytes)")
    print(f"SHA-256: {sha}")
    print(f"Paridade PyTorch vs ONNX (T=50,100,350): OK (max_abs_diff={max_diff_all:.2e})")


if __name__ == "__main__":
    main()
