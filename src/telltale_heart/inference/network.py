"""A small convolutional network that learns from the pulse waves themselves.

It can pick up patterns that the measurements miss, but needs many hundreds of videos for that.
"""

from pathlib import Path

import numpy as np
import torch
from torch import nn

from .classifier import Windows

EPOCHS, BATCH = 40, 64
STEP, GENTLE_STEP = 1e-3, 1e-4  # fine-tuning adjusts what a model knows without erasing it
_MIRROR = [0, 2, 1, 3, 5, 4]  # forehead, left and right cheek, for each of the two methods


class NetworkModel:
    """See `classifier` for what every model offers. Fitting a loaded model fine-tunes it."""

    suffix = ".pt"

    def __init__(self):
        self.info: dict = {}
        self._net: nn.Module | None = None

    def fit(self, data: Windows, real: np.ndarray) -> None:
        torch.manual_seed(0)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        step = GENTLE_STEP if self._net else STEP
        net = (self._net or _network(data.waves.shape[1])).to(device).train()
        waves = torch.from_numpy(data.waves).to(device)
        target = torch.from_numpy(real.astype(np.float32)).to(device)
        # Balanced, because most datasets hold several fakes for every real video.
        cost = nn.BCEWithLogitsLoss(pos_weight=(1 - target).sum() / target.sum())
        optimiser = torch.optim.AdamW(net.parameters(), lr=step, weight_decay=0.01)
        pace = torch.optim.lr_scheduler.CosineAnnealingLR(optimiser, EPOCHS)
        for _ in range(EPOCHS):
            for chosen in torch.randperm(len(waves), device=device).split(BATCH):
                if len(chosen) < 2:
                    continue  # batch normalisation needs something to compare with
                batch = waves[chosen]
                mirrored = torch.rand(len(batch), device=device) < 0.5  # a mirror image is as real
                batch[mirrored] = batch[mirrored][:, _MIRROR]
                optimiser.zero_grad()
                cost(net(batch)[:, 0], target[chosen]).backward()
                optimiser.step()
            pace.step()
        self._net = net.cpu().eval()

    @torch.inference_mode()
    def predict(self, data: Windows) -> np.ndarray:
        return torch.sigmoid(self._net(torch.from_numpy(data.waves))[:, 0]).numpy()

    def save(self, path: Path) -> None:
        torch.save({"weights": self._net.state_dict(), "info": self.info}, path)

    @classmethod
    def load(cls, path: Path) -> "NetworkModel":
        # `weights_only` keeps a model file from running code on this computer.
        stored, model = torch.load(path, weights_only=True, map_location="cpu"), cls()
        net = _network(stored["weights"]["0.weight"].shape[1])
        net.load_state_dict(stored["weights"])
        model._net, model.info = net.eval(), dict(stored["info"])
        return model


def _network(channels: int) -> nn.Sequential:
    def block(inputs, outputs):
        convolution = nn.Conv1d(inputs, outputs, 9, stride=2, padding=4)
        return convolution, nn.BatchNorm1d(outputs), nn.ReLU()

    return nn.Sequential(
        *block(channels, 32),
        *block(32, 64),
        *block(64, 64),
        nn.AdaptiveAvgPool1d(1),
        nn.Flatten(),
        nn.Dropout(0.5),
        nn.Linear(64, 1),
    )
