"""Glass anatomy is see-through: a statistical blob inside the subcortex stays visible.

The glass subcortex shader computes its own fresnel alpha. It used to be drawn as an opaque,
depth-writing solid whenever the anatomy opacity was 1 (the default), so a panel that showed the
anatomy role hid every blob inside the striatum or thalamus, the blobs a glass-brain projection
shows most clearly. A panel that set its own anatomyOpacity below 1 was always see-through, so it
is the reference: a real headless render of a ball in the left putamen, seen from the left, must
show the same blob with the default anatomy settings as with anatomyOpacity 0.55.
"""
import numpy as np
import pytest
from PIL import Image

import comicbrain as gb
from comicbrain.render import RenderSession

AFF = np.diag([2.0, 2.0, 2.0, 1.0])
AFF[:3, 3] = [-90, -126, -72]
SHAPE = (91, 109, 91)


def _ball(centre, radius, value):
    ijk = np.indices(SHAPE).reshape(3, -1).T
    xyz = (AFF @ np.c_[ijk, np.ones(len(ijk))].T).T[:, :3]
    d = np.linalg.norm(xyz - np.asarray(centre, float), axis=1).reshape(SHAPE)
    return np.where(d <= radius, value, 0).astype(np.float32)


def _layout(anatomy_opacity=None):
    panel = {"id": "p0", "camera": {"plane": "left_lateral"}, "cell": {"row": 0, "col": 0},
             "framing": {"fit": "shared"}, "content": {"roles": ["cortex", "anatomy", "voxel"], "hemisphere": "lh"}}
    if anatomy_opacity is not None:
        panel["anatomyOpacity"] = anatomy_opacity
    return {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]}, "panels": [panel]}


@pytest.fixture(scope="module")
def session():
    s = RenderSession()
    yield s
    s.close()


def _red_pixels(session, vol, tmp_path, anatomy_opacity=None):
    out = tmp_path / f"anatomy_{anatomy_opacity}.png"
    gb.render((vol, AFF), out=str(out), layout=_layout(anatomy_opacity),
              style={"voxel": {"representation": "smooth", "edges": {"enabled": False}}},
              threshold=2.3, cmap="Reds", gamma=1, clim=[0, 10], width=360, height=300, scale=1,
              colorbar=False, session=session)
    rgb = np.asarray(Image.open(out).convert("RGB"), dtype=int)
    return int(((rgb[..., 0] - rgb[..., 1]) > 60).sum())


def test_glass_subcortex_does_not_hide_a_blob_inside_it(session, tmp_path):
    putamen = _ball([-25, 3, 1], 7, 9.0)
    reference = _red_pixels(session, putamen, tmp_path, anatomy_opacity=0.55)
    default = _red_pixels(session, putamen, tmp_path)
    assert reference > 150, reference                  # the blob shows through cortex and subcortex
    assert default > 0.9 * reference, (default, reference)
