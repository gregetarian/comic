"""Write simulated_values.txt: simulated values, one per region, for the 1,014 regions listed in
model_order_names.txt (14 subcortical structures, then the 1,000 Schaefer 7-network parcels).

The values are made up for display. Each network has its own mean change, parcels vary smoothly
around it, and a little noise is added, so the map looks like a typical signed, mostly positive
contrast between two conditions. The seed is fixed, so the file is reproducible.

    python examples/parcels_1014/make_values.py
"""
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
rng = np.random.default_rng(1014)

NETWORK_MEAN = {"Vis": 2.0, "SomMot": 1.2, "DorsAttn": 1.5, "SalVentAttn": 0.8,
                "Limbic": -0.2, "Cont": 0.6, "Default": 0.2}
SUBCORTEX = {"thal": 1.3, "caud": 1.5, "put": 0.45, "pall": 0.65, "hipp": 0.3, "amyg": -0.2, "acc": 0.9}

names = (HERE / "model_order_names.txt").read_text().split()
values = []
for name in names:
    _, hemi, network, *rest = name.split("_")
    if network == "Subcortex":
        v = SUBCORTEX[rest[0]] + (0.1 if hemi == "RH" else 0.0)
    else:
        v = NETWORK_MEAN[network] + 0.6 * np.sin(int(rest[-1]) / 6.0) + rng.normal(0, 0.25)
    values.append(round(float(v), 4))
np.savetxt(HERE / "simulated_values.txt", values, fmt="%.4f")
print(f"{len(values)} values, {min(values):.2f} to {max(values):.2f}")
