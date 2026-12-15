"""Peak colouring (style.voxel.colorBy, CLI --color-by): real headless renders.

A blob's mesh sits at its edge, where values are near the threshold. 'peak' (the default)
colours each point by the strongest value of ITS blob along the line of sight, as a glass-brain
maximum-intensity projection does; 'surface' keeps the value under the mesh. Volume-only renders
(template 'none') on a white background with a linear grey scale make the colour a direct
readout of the value: Greys runs from white (0) to black (the top of clim).
"""
import numpy as np
import pytest
from PIL import Image

import comicbrain as gb
from comicbrain.render import RenderSession

AFF = np.diag([2.0, 2.0, 2.0, 1.0])
AFF[:3, 3] = [-90, -126, -72]
SHAPE = (91, 109, 91)


def _dist(centre):
    ijk = np.indices(SHAPE).reshape(3, -1).T
    xyz = (AFF @ np.c_[ijk, np.ones(len(ijk))].T).T[:, :3]
    return np.linalg.norm(xyz - np.asarray(centre, float), axis=1).reshape(SHAPE)


@pytest.fixture(scope="module")
def session():
    s = RenderSession(template_dir=None)
    yield s
    s.close()


def _centre_lum(session, vol, tmp_path, colorBy, view="left_lateral"):
    out = tmp_path / f"{colorBy}_{view}.png"
    style = {"voxel": {"representation": "smooth", "colorBy": colorBy, "edges": {"enabled": False}}}
    gb.render((vol.astype(np.float32), AFF), out=str(out), views=[view], grid="1x1", style=style,
              threshold=2.3, cmap="Greys", gamma=1, clim=[0, 15], template="none",
              width=300, height=300, scale=1, colorbar=False, session=session)
    lum = np.asarray(Image.open(out).convert("L"), dtype=float)
    ys, xs = np.nonzero(lum < 250)
    assert len(ys) > 1000, "the blob did not render"
    cy, cx = int(ys.mean()), int(xs.mean())
    return lum[cy - 2:cy + 3, cx - 2:cx + 3].mean()


def test_peak_reaches_the_blob_core(session, tmp_path):
    # Value 14.5 at the centre falling to 2.5 at the edge: the surface sits at the pale edge.
    d = _dist([0, 0, 0])
    graded = np.where(d <= 12, 2.5 + 12 * (1 - d / 12), 0)
    surface = _centre_lum(session, graded, tmp_path, "surface")
    peak = _centre_lum(session, graded, tmp_path, "peak")
    assert surface > 180, surface      # near-threshold edge value: light grey
    assert peak < 60, peak             # the core value seen through the blob: near black


def test_peak_never_borrows_a_blob_behind(session, tmp_path):
    # A weak blob (5) in front of a strong one (14) on the same line of sight, 40 mm apart.
    pair = np.where(_dist([-30, 0, 0]) <= 10, 5.0, 0) + np.where(_dist([30, 0, 0]) <= 10, 14.0, 0)
    front_weak = _centre_lum(session, pair, tmp_path, "peak", "left_lateral")
    front_strong = _centre_lum(session, pair, tmp_path, "peak", "right_lateral")
    assert front_weak > 150, front_weak       # Greys(5/15) stays light grey
    assert front_strong < 60, front_strong    # seen from the other side, the strong blob is in front
