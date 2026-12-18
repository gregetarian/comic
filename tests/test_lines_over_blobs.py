"""Cortex lines are drawn over a blob behind the cortex and hidden by a blob in front of it.

A cortex fold line lies on the surface nearest the viewer. A statistical blob seen through the
glass cortex lies behind that surface, so it must leave the line alone; the renderer used to hide
every cortex line wherever a blob overlapped it on screen. A blob that really lies in front of the
cortex still hides the lines under it: here a ball in the left cerebellum, seen from below, lies
between the camera and the ventral surface of the occipital and temporal lobes.

Each case renders one view twice at the same framing, with and without the ball, and counts the
dark line pixels inside the ball's outline on screen.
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


def _ball(centre, radius, value=9.0):
    ijk = np.indices(SHAPE).reshape(3, -1).T
    xyz = (AFF @ np.c_[ijk, np.ones(len(ijk))].T).T[:, :3]
    d = np.linalg.norm(xyz - np.asarray(centre, float), axis=1).reshape(SHAPE)
    return np.where(d <= radius, value, 0).astype(np.float32)


@pytest.fixture(scope="module")
def session():
    s = RenderSession()
    yield s
    s.close()


def _render(session, vol, tmp_path, name, roles, plane):
    layout = {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
              "panels": [{"id": "p0", "camera": {"plane": plane}, "cell": {"row": 0, "col": 0},
                          "framing": {"fit": "content"},
                          "content": {"roles": roles, "hemisphere": "lh"}}]}
    out = tmp_path / f"{name}.png"
    # 3.5 px lines: the default 1 px lines are anti-aliased to grey at scale 1, too light to count.
    cb.render((vol, AFF), out=str(out), layout=layout,
              style={"voxel": {"representation": "smooth", "edges": {"enabled": False}},
                     "outline": {"width": 3.5}},
              threshold=2.3, cmap="Reds", gamma=1, clim=[0, 10], width=480, height=360, scale=1,
              colorbar=False, session=session)
    return np.asarray(Image.open(out).convert("RGB"), dtype=int)


def _line_pixels(session, vol, tmp_path, name, plane):
    """Dark pixels inside the ball's outline with the ball shown and with the cortex alone."""
    shown = _render(session, vol, tmp_path, name, ["cortex", "voxel"], plane)
    alone = _render(session, vol, tmp_path, name + "_alone", ["cortex"], plane)
    red = (shown[..., 0] - shown[..., 1]) > 60
    # The ball's outline on screen: its red pixels, with the lines drawn across it closed over.
    region = ndimage.binary_fill_holes(ndimage.binary_closing(red, iterations=6))
    region = ndimage.binary_erosion(region, iterations=2)       # off the ball's own rim
    dark_shown, dark_alone = shown.max(axis=-1) < 90, alone.max(axis=-1) < 90
    # The two renders share their framing: away from the ball, the same lines in the same places.
    away = ~ndimage.binary_dilation(red, iterations=8)
    same = (dark_shown & dark_alone & away).sum() / max(1, ((dark_shown | dark_alone) & away).sum())
    assert same > 0.9, same
    return int(region.sum()), int((dark_shown & region).sum()), int((dark_alone & region).sum())


def test_cortex_lines_stay_on_a_blob_behind_the_cortex(session, tmp_path):
    # 12 mm ball in the white matter under the left lateral sulcus: about 20 mm behind the surface.
    area, shown, alone = _line_pixels(session, _ball([-30, -20, 8], 12), tmp_path, "deep", "left_lateral")
    assert area > 1500, area
    assert alone > 80, alone                                     # lines cross the ball's outline
    assert shown > 0.85 * alone, (shown, alone)                  # and stay drawn over the blob


def test_a_blob_in_front_of_the_cortex_hides_its_lines(session, tmp_path):
    # 8 mm ball in the left cerebellum, 10 mm or more below the tentorial surface of the cortex.
    area, shown, alone = _line_pixels(session, _ball([-25, -65, -36], 8), tmp_path, "front", "ventral")
    assert area > 300, area
    assert alone > 60, alone                                     # lines cross the ball's outline
    assert shown < 0.15 * alone, (shown, alone)                  # and the ball in front hides them
