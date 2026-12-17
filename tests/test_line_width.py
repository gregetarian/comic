"""Line widths in headless Chromium: `outline.width` is the stroke's full thickness in output
pixels, the same across and up, whatever the grid. The outline shaders used to step in depth-target
texels, and each panel's view is stretched over the whole canvas-sized target, so a 1x2 figure drew
its horizontal lines twice as thick as its vertical ones, and lines thinned as panels were added."""
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
WIDTH = 6
# Lateral views only: the midline of a dorsal or anterior view puts two hemisphere outlines side
# by side, which reads as one stroke twice as thick.
PLANES = ["left_lateral", "right_lateral", "right_lateral", "left_lateral"]


def _runs(mask):
    """For each pixel, the length of the run of True it sits in along its row (0 where False)."""
    out = np.zeros(mask.shape, dtype=int)
    for i, row in enumerate(mask):
        edges = np.flatnonzero(np.diff(np.r_[0, row.astype(np.int8), 0]))
        for start, end in zip(edges[::2], edges[1::2]):
            out[i, start:end] = end - start
    return out


def stroke_thickness(gray, long=25):
    """The commonest thickness of the long vertical strokes (their run across) and of the long
    horizontal strokes (their run up). The commonest rather than the median, as two lines running
    close together merge into one thicker band, and the more folds a figure draws, the more of
    those bands it has."""
    dark = gray < 100
    across, up = _runs(dark), _runs(dark.T).T
    vertical = across[dark & (up >= long) & (across < long)]
    horizontal = up[dark & (across >= long) & (up < long)]
    return float(np.bincount(vertical).argmax()), float(np.bincount(horizontal).argmax())


def _render(tmp_path, rows, cols):
    import comicbrain
    from PIL import Image
    panels = [{"id": f"p{i}", "cell": {"row": i // cols, "col": i % cols}, "camera": {"plane": p},
               "content": {"roles": ["cortex"], "hemisphere": p[0] + "h"}}
              for i, p in enumerate(PLANES[: rows * cols])]
    spec = {"version": "2.0",
            "layout": {"mode": "grid", "panels": panels,
                       "grid": {"rows": rows, "cols": cols, "rowWeights": [1] * rows, "colWeights": [1] * cols}},
            "style": {"outline": {"width": WIDTH}},
            "render": {"width": 400 * cols, "height": 300 * rows, "pixelRatio": 1,
                       "background": "#ffffff", "colorbar": False}}
    out = tmp_path / f"grid_{rows}x{cols}.png"
    comicbrain.render_spec(spec, str(ROOT / "comicbrain" / "web" / "test_sphere.nii.gz")).save(out)
    return np.asarray(Image.open(out).convert("L"))


@pytest.mark.slow
@pytest.mark.parametrize("rows,cols", [(1, 1), (1, 2), (2, 2)])
def test_lines_are_as_thick_across_as_up_in_every_grid(tmp_path, rows, cols):
    vertical, horizontal = stroke_thickness(_render(tmp_path, rows, cols))
    assert abs(vertical - WIDTH) <= 1, f"{rows}x{cols}: vertical strokes are {vertical} px, not {WIDTH}"
    assert abs(horizontal - WIDTH) <= 1, f"{rows}x{cols}: horizontal strokes are {horizontal} px, not {WIDTH}"
