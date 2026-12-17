"""A parcel table is drawn with crisp parcel edges.

Parcel borders are drawn along a smoothed contour that cuts across triangles. A map blended across
each triangle from its three vertex colours therefore left pale teeth on both sides of every border
line. A map that is constant within every parcel is now split exactly on that contour, each side
taking its own parcel's colour.

The test renders the same values twice: as a parcel table, and as per-vertex maps with one vertex
nudged by 1e-6. The nudged map is no longer constant within that parcel, so it keeps the old blend.
Neighbouring parcels alternate between a blue and a red value, so a blend of two neighbours shows as
purple, a hue that neither parcel has.
"""
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from scipy import ndimage

from comicbrain import parcels
from comicbrain.render import RenderSession

ATLAS = "schaefer100_17"
PARCELS = Path(__file__).resolve().parent.parent / "comicbrain" / "web" / "data" / "parcels"
LAYOUT = {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
          "panels": [{"id": "p0", "camera": {"plane": "left_lateral"}, "cell": {"row": 0, "col": 0},
                      "framing": {"fit": "content"},
                      "content": {"roles": ["cortex", "voxel"], "hemisphere": "lh"}}]}
# 3.5 px fold lines cover the edges where a gyrus hides a parcel of the other colour behind it. The
# default 1 px lines leave the anti-aliased switch there, purple pixels that are not border teeth.
STYLE = {"colormap": "RdBu_r", "clim": [-1, 1], "gamma": 1, "positiveOnly": False,
         "voxel": {"representation": "surface", "clusterMin": 0, "surfaceBase": "#dcdcdc"},
         "parcellation": {"enabled": True, "atlas": ATLAS}, "outline": {"width": 3.5}}


@pytest.fixture(scope="module")
def session():
    if not (PARCELS / f"{ATLAS}.bin.gz").exists():
        pytest.skip(f"{ATLAS} is not baked")
    s = RenderSession()
    yield s
    s.close()


def _values():
    names = json.loads((PARCELS / f"{ATLAS}.json").read_text())["names"]
    return {n: (0.6 if i % 2 else -0.6) for i, n in enumerate(names)}


def _render(session, tmp_path, name, input_map):
    out = tmp_path / f"{name}.png"
    session.render(None, str(out), layout=LAYOUT, style=STYLE, threshold=1e-9, cmap="RdBu_r",
                   width=900, height=600, scale=1, colorbar=False, input_maps=[input_map])
    return np.asarray(Image.open(out).convert("RGB"), dtype=float) / 255.0


def _purple(img):
    """Saturated pixels with a purple or magenta hue (250 to 340 degrees)."""
    mx, mn = img.max(-1), img.min(-1)
    chroma = mx - mn
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    safe = np.maximum(chroma, 1e-6)
    hue = np.where(mx == r, ((g - b) / safe) % 6, np.where(mx == g, (b - r) / safe + 2, (r - g) / safe + 4)) * 60
    return (chroma / np.maximum(mx, 1e-6) > 0.12) & (mx > 0.25) & (hue >= 250) & (hue <= 340)


def test_parcel_table_switches_colour_on_the_border_line(session, tmp_path):
    values = _values()
    table = tmp_path / "alternating.csv"
    table.write_text("region,value\n" + "".join(f"{k},{v}\n" for k, v in values.items()))
    crisp = _render(session, tmp_path, "table", {"type": "parcel", "path": str(table), "atlas": ATLAS})

    maps, _ = parcels.table_to_maps(values, ATLAS, PARCELS)
    lh = np.array(maps["lh"], dtype=np.float32)
    lh[np.flatnonzero(lh)[0]] += 1e-6                      # no longer constant within its parcel
    blended = _render(session, tmp_path, "nudged",
                      {"type": "surface", "lh": lh, "rh": np.array(maps["rh"], dtype=np.float32)})

    n_crisp, n_blend = int(_purple(crisp).sum()), int(_purple(blended).sum())
    print(f"purple pixels: crisp {n_crisp}, blended {n_blend}")
    assert n_blend > 300, f"the blended render shows only {n_blend} purple pixels: the test no longer sees teeth"
    assert n_crisp < 0.05 * n_blend, f"{n_crisp} purple pixels with crisp edges, {n_blend} without"

    # Away from the borders nothing changes: the parcels keep their colours.
    dark = blended.max(-1) < 0.35
    far = ndimage.distance_transform_edt(~dark) > 12
    diff = np.abs(crisp - blended).max(-1)
    assert np.percentile(diff[far], 99) < 0.02
