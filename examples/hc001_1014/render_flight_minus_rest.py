"""Paint a 1,014-region model map (Schaefer-1000 7-network + 14 aseg structures) on one scale.

Writes flight_minus_rest_Hz.csv (the named table) and flight_minus_rest.png (+ _colorbars.png).
The same figure from the shell:

    comic render --parcel-values flight_minus_rest_Hz.csv --parcel-atlas schaefer1000_7 \
        --spec cortex_subcortex_6.json -o flight_minus_rest.png
"""
from pathlib import Path

import numpy as np

import comic
from comic.parcels import model_vector_to_table, write_value_table

HERE = Path(__file__).resolve().parent

values = np.loadtxt(HERE / "flight_minus_rest_Hz.txt")                    # (1014,)
names = (HERE / "model_order_names.txt").read_text().split()             # (1014,)
table = model_vector_to_table(values, names, atlas="schaefer1000_7")
csv = write_value_table(table, HERE / "flight_minus_rest_Hz.csv")
print(f"{len(table)} regions -> {csv}; range {values.min():.3f}..{values.max():.3f} Hz")

fig = comic.render_spec(HERE / "cortex_subcortex_6.json",
                        {"type": "parcel", "path": str(csv), "atlas": "schaefer1000_7"})
fig.save(HERE / "flight_minus_rest.png")
