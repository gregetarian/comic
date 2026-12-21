"""Tapered fold lines in headless Chromium (`style.outline.stroke`, 'tapered' by default).

A fold is inked where the depth of the cortex steps by more than `outline.threshold` between two
points a line width apart. A deep fold is therefore drawn at the full width, a shallow fold thinner,
and a line narrows to a point where its fold flattens out. Lowering the threshold inks shallower
folds and thickens the lines already drawn, so the cortex reads from its lines alone with the glass
switched off.

`stroke: 'uniform'` traces the same folds with strokes of one width, and the threshold then changes
which folds are traced but not how thick they are.
"""
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from scipy import ndimage

import comicbrain
from comicbrain.render import RenderSession

ROOT = Path(__file__).resolve().parent.parent
WIDTH = 6


@pytest.fixture(scope="module")
def session():
    s = RenderSession()
    yield s
    s.close()


def _ink(session, tmp_path, name, **outline):
    """The line pixels of a left lateral cortex drawn with no glass, so only the lines are dark."""
    spec = {"version": "2.0",
            "layout": {"mode": "grid",
                       "panels": [{"id": "p0", "cell": {"row": 0, "col": 0}, "camera": {"plane": "left_lateral"},
                                   "content": {"roles": ["cortex"], "hemisphere": "lh"}}],
                       "grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]}},
            "style": {"glass": {"maxOpacity": 0}, "outline": {"width": WIDTH, **outline}},
            "render": {"width": 800, "height": 600, "pixelRatio": 1, "background": "#ffffff", "colorbar": False}}
    out = tmp_path / f"{name}.png"
    comicbrain.render_spec(spec, str(ROOT / "comicbrain" / "web" / "test_sphere.nii.gz"), session=session).save(out)
    return np.asarray(Image.open(out).convert("L")) < 100


def _thin_share(ink):
    """The share of the lines' centre pixels where the line is at most 3 px thick."""
    d = ndimage.distance_transform_edt(ink)
    centre = ink & (d == ndimage.maximum_filter(d, 3))
    return float((2 * d[centre] - 1 <= 3).mean())


@pytest.mark.slow
def test_tapered_lines_thin_out_and_follow_the_threshold(session, tmp_path):
    few, some, many = (_ink(session, tmp_path, f"tapered_{t}", threshold=t) for t in (0.03, 0.012, 0.006))
    assert some.sum() > 1.3 * few.sum(), "halving the threshold should ink clearly more of the folds"
    assert many.sum() > 1.3 * some.sum(), "halving the threshold should ink clearly more of the folds"
    assert _thin_share(some) > 0.03, "tapered lines should narrow where a fold flattens out"


@pytest.mark.slow
def test_uniform_stroke_keeps_one_width_and_differs_from_tapered(session, tmp_path):
    tapered = _ink(session, tmp_path, "tapered", threshold=0.012)
    uniform = _ink(session, tmp_path, "uniform", threshold=0.012, stroke="uniform")
    assert _thin_share(uniform) < 0.01, "uniform strokes should not thin out"
    assert (tapered != uniform).sum() > 2000, "the two line styles should draw different figures"
    # An explicit 'tapered' is the default.
    assert np.array_equal(tapered, _ink(session, tmp_path, "explicit", threshold=0.012, stroke="tapered"))
