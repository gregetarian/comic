"""The highlight outline, its glow, and a surface map that stays on the visible face of the cortex.

The map is a cone of values centred on the left lateral surface, painted on the cortex
(`representation: surface`): 8 and above within about 13 mm of its centre and 4 and above within
about 27 mm.

The highlight draws a line round the part of the map at or beyond a threshold, and a glow outside
that line. With the highlight off the figure is unchanged.

The last test is for a fault the highlight exposed. A surface map is drawn on front faces only, and
where it leaves the cortex unpainted nothing in the depth buffer hides the folds behind. Fold walls
on the lateral side of the hemisphere that happen to face a medial camera therefore showed through
the medial surface as slivers of colour.
"""
import numpy as np
import pytest
from PIL import Image
from scipy import ndimage

import comicbrain as cb
from comicbrain.render import RenderSession

AFF = np.diag([2.0, 2.0, 2.0, 1.0])
AFF[:3, 3] = [-90, -126, -72]
SHAPE = (91, 109, 91)
LINE, GLOW = "#ff00ff", "#00ff00"


def _cone(centre=(-60, -36, 28), peak=12.0, slope=0.3):
    ijk = np.indices(SHAPE).reshape(3, -1).T
    xyz = (AFF @ np.c_[ijk, np.ones(len(ijk))].T).T[:, :3]
    d = np.linalg.norm(xyz - np.asarray(centre, float), axis=1).reshape(SHAPE)
    return np.clip(peak - slope * d, 0, None).astype(np.float32)


@pytest.fixture(scope="module")
def session():
    s = RenderSession()
    yield s
    s.close()


def _render(session, tmp_path, name, highlight=None, plane="left_lateral", threshold=4.0):
    layout = {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
              "panels": [{"id": "p0", "camera": {"plane": plane}, "cell": {"row": 0, "col": 0},
                          "framing": {"fit": "content"},
                          "content": {"roles": ["cortex", "voxel"], "hemisphere": "lh"}}]}
    style = {"voxel": {"representation": "surface", "edges": {"enabled": False}}}
    if highlight is not None:
        style["highlight"] = highlight
    out = tmp_path / f"{name}.png"
    cb.render([(_cone(), AFF)], out=str(out), layout=layout, style=style, threshold=[threshold],
              cmap="Blues", gamma=1, clim=[0, 12], width=480, height=360, scale=1, colorbar=False,
              session=session)
    return np.asarray(Image.open(out).convert("RGB"), dtype=int)


def _magenta(img):
    return (img[..., 0] > 170) & (img[..., 2] > 170) & (img[..., 1] < 90)


def _green(img):
    return (img[..., 1] - np.maximum(img[..., 0], img[..., 2])) > 25


def _blue(img):
    return (img[..., 2] - img[..., 0]) > 40


def _box(mask):
    ys, xs = np.nonzero(mask)
    return (xs.max() - xs.min() + 1) * (ys.max() - ys.min() + 1)


def test_the_highlight_outlines_the_values_beyond_its_threshold(session, tmp_path):
    plain = _render(session, tmp_path, "plain")
    off = _render(session, tmp_path, "off", {"enabled": False, "color": LINE, "width": 4})
    assert np.array_equal(plain, off)
    assert not _magenta(plain).any()

    # With no threshold of its own the line follows the edge of the map as displayed.
    at_display = _magenta(_render(session, tmp_path, "display", {"enabled": True, "color": LINE, "width": 4}))
    strict = _magenta(_render(session, tmp_path, "strict",
                              {"enabled": True, "threshold": 8, "color": LINE, "width": 4}))
    assert at_display.sum() > 150 and strict.sum() > 60, (at_display.sum(), strict.sum())
    painted = _blue(plain)
    assert _box(strict) < 0.6 * _box(at_display) <= 1.3 * _box(painted)
    # A closed line: the strict outline lies inside the painted patch and leaves its middle alone.
    ys, xs = np.nonzero(strict)
    assert painted[ys, xs].mean() > 0.9
    cy, cx = int(ys.mean()), int(xs.mean())
    assert not strict[cy, cx]

    wide = _magenta(_render(session, tmp_path, "wide",
                            {"enabled": True, "threshold": 8, "color": LINE, "width": 9}))
    assert wide.sum() > 1.6 * strict.sum()


def test_the_glow_starts_at_the_line_and_fades_outwards(session, tmp_path):
    base = {"enabled": True, "threshold": 8, "color": LINE, "width": 3}
    line = _render(session, tmp_path, "line", base)
    glow = _render(session, tmp_path, "glow", {**base, "glow": {"radius": 9, "color": GLOW, "opacity": 0.9}})
    ring = ndimage.binary_dilation(_magenta(line), iterations=2)
    # The outlined patch is the part of the map that a display threshold of 8 leaves painted.
    inside = _blue(_render(session, tmp_path, "patch", threshold=8.0)) & ~ring
    assert inside.sum() > 300, int(inside.sum())
    changed = np.abs(glow - line).sum(axis=2) > 12
    assert changed.sum() > 1500, int(changed.sum())
    assert (changed & inside).sum() < 0.01 * changed.sum(), int((changed & inside).sum())
    # The glow is green and fades: strongest beside the line, weaker farther from it.
    excess = (glow[..., 1] - line[..., 1])[changed & ~ring]
    reach = ndimage.distance_transform_edt(~ring)[changed & ~ring]
    assert (excess > 0).mean() > 0.97
    near, far = excess[reach <= np.percentile(reach, 30)], excess[reach >= np.percentile(reach, 80)]
    assert near.mean() > 1.5 * far.mean() > 0, (near.mean(), far.mean())


def test_a_surface_map_stays_on_the_visible_face_of_the_cortex(session, tmp_path):
    lateral = _render(session, tmp_path, "lateral", plane="left_lateral", threshold=2.0)
    medial = _render(session, tmp_path, "medial", plane="left_medial", threshold=2.0)
    assert _blue(lateral).sum() > 1500
    assert _blue(medial).sum() == 0, int(_blue(medial).sum())
