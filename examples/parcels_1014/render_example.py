"""Paint the simulated 1,014-region map (Schaefer-1000 7-network + 14 aseg structures) on one scale.

Writes simulated_values.csv (the named table) and simulated.png (+ _colorbars.png).
The same figure from the shell:

    comicbrain render --parcel-values simulated_values.csv --parcel-atlas schaefer1000_7 \
        --spec cortex_subcortex.json -o simulated.png
"""
from pathlib import Path

import numpy as np

import comicbrain as cb
from comicbrain.parcels import model_vector_to_table, write_value_table

HERE = Path(__file__).resolve().parent

values = np.loadtxt(HERE / "simulated_values.txt")                       # (1014,)
names = (HERE / "model_order_names.txt").read_text().split()             # (1014,)
table = model_vector_to_table(values, names, atlas="schaefer1000_7")
csv = write_value_table(table, HERE / "simulated_values.csv")
print(f"{len(table)} regions -> {csv}; range {values.min():.3f}..{values.max():.3f}")

fig = cb.render_spec(HERE / "cortex_subcortex.json",
                     {"type": "parcel", "path": str(csv), "atlas": "schaefer1000_7"})
fig.save(HERE / "simulated.png")
