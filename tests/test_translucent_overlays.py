"""A translucent overlay stays whole behind the glass cortex, and an opaque overlay keeps its
outline inside it.

The manuscript's Figure 4 loads one map twice: a strict copy, opaque and outlined in black, and a
lenient copy at 40% opacity around it. Two faults spoiled that display. The translucent copy was
drawn after the glass cortex, which writes depth, so each part of it behind the cortical surface
failed the depth test and vanished. And every overlay's outline was clipped against the nearest
depth of all the overlays, so the strict copy's outline lay behind the translucent copy's surface
everywhere and was never drawn.

The map here is a cone of values under the left lateral sulcus: 8 and above within about 6 mm of
its centre and 2.3 and above within about 14 mm, all of it inside the cortical surface.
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
STRICT, LENIENT = 8.0, 2.3


def _cone(centre=(-30, -20, 8), peak=12.0, slope=0.7):
    ijk = np.indices(SHAPE).reshape(3, -1).T
    xyz = (AFF @ np.c_[ijk, np.ones(len(ijk))].T).T[:, :3]
    d = np.linalg.norm(xyz - np.asarray(centre, float), axis=1).reshape(SHAPE)
    return np.clip(peak - slope * d, 0, None).astype(np.float32)


@pytest.fixture(scope="module")
def session():
    s = RenderSession()
    yield s
    s.close()


def _render(session, tmp_path, name, overlays, thresholds, glass=None):
    """The left lateral view of one copy of the cone per entry of `overlays`, with the glass cortex."""
    vol = _cone()
    layout = {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
              "panels": [{"id": "p0", "camera": {"plane": "left_lateral"}, "cell": {"row": 0, "col": 0},
                          "framing": {"fit": "content"},
                          "content": {"roles": ["cortex", "voxel"], "hemisphere": "lh"}}]}
    out = tmp_path / f"{name}.png"
    cb.render([(vol, AFF)] * len(overlays), out=str(out), layout=layout,
              style={"voxel": {"representation": "smooth", "edges": {"enabled": False}}, "overlays": overlays,
                     **({"glass": glass} if glass else {})},
              threshold=thresholds, cmap="Reds", gamma=1, clim=[0, 12], width=480, height=360, scale=1,
              colorbar=False, session=session)
    return np.asarray(Image.open(out).convert("RGB"), dtype=int)


def _red(img, cut):
    return (img[..., 0] - img[..., 2]) > cut


def test_a_translucent_overlay_keeps_its_extent_behind_the_glass(session, tmp_path):
    opaque = _render(session, tmp_path, "opaque", [{}], [LENIENT])
    clear = _render(session, tmp_path, "clear", [{"voxel": {"opacity": 0.4}}], [LENIENT])
    area = int(_red(opaque, 40).sum())
    assert area > 1500, area
    seen = int((_red(clear, 15) & _red(opaque, 40)).sum())
    assert seen > 0.9 * area, (seen, area)


def test_an_opaque_overlay_keeps_its_outline_inside_a_translucent_one(session, tmp_path):
    def strict(edges):
        return {"voxel": {"edges": {"enabled": edges, "mode": "outer", "color": "#000000", "width": 3}}}
    lenient = {"voxel": {"opacity": 0.4}}
    # A faint glass cortex (0.09, the default, set here so the test does not depend on it): a cortex
    # above 1 veils the blob in white where the cortex faces the viewer, so the strict copy would
    # no longer show the deep red that finds it below.
    faint = {"maxOpacity": 0.09}
    lined = _render(session, tmp_path, "lined", [strict(True), lenient], [STRICT, LENIENT], faint)
    plain = _render(session, tmp_path, "plain", [strict(False), lenient], [STRICT, LENIENT], faint)
    added = (lined.max(axis=-1) < 70) & (plain.max(axis=-1) >= 70)
    # The strict copy on screen: its darkest red, with the fold lines across it closed over.
    core = ndimage.binary_fill_holes(ndimage.binary_closing(
        (plain[..., 0] > 90) & (plain[..., 1] < 40), iterations=4))
    assert core.sum() > 300, int(core.sum())
    near = ndimage.binary_dilation(core, iterations=6) & ~ndimage.binary_erosion(core, iterations=6)
    assert added.sum() > 120, int(added.sum())                   # the outline is drawn
    assert (added & near).sum() > 0.9 * added.sum(), (int((added & near).sum()), int(added.sum()))
