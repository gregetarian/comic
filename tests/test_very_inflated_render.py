"""The cortex lines of a very inflated surface, drawn in a headless browser.

A very inflated surface has no folds left, so its lines run along the sulcal fundi. By default
(style.outline.sulci 'landmarks') only the central sulcus and the lateral fissure are drawn; 'all'
draws every sulcus. Each case paints the surface one flat colour, so the only dark pixels well
inside the brain's outline are lines. Run for both bundled meshes: fsaverage, whose very inflated
surface loads on first use, and fs_LR 32k, chosen by the map's vertex count."""
import numpy as np
import pytest
from PIL import Image
from scipy import ndimage

NVERTS = {"fsaverage": 163842, "fslr32k": 32492}
LAYOUT = {"grid": {"rows": 1, "cols": 1, "rowWeights": [1], "colWeights": [1]},
          "panels": [{"id": "p0", "camera": {"plane": "left_lateral"}, "cell": {"row": 0, "col": 0},
                      "framing": {"fit": "content"},
                      "content": {"roles": ["cortex", "voxel"], "hemisphere": "lh"}}]}


@pytest.fixture(scope="module")
def session():
    from comicbrain.render import RenderSession
    s = RenderSession()
    yield s
    s.close()


def _lines(session, tmp_path, mesh, outline):
    """Mask of the dark pixels well inside the brain's outline in a lateral view."""
    style = {"cortexSurface": "veryinflated", "colormap": "RdBu_r", "clim": [-1, 1], "gamma": 1,
             "positiveOnly": False, "voxel": {"representation": "surface", "clusterMin": 0},
             "outline": outline}
    flat = np.full(NVERTS[mesh], 0.5, np.float32)
    out = tmp_path / f"{mesh}_{outline.get('sulci', 'off')}.png"
    session.render(None, str(out), layout=LAYOUT, style=style, threshold=1e-9, cmap="RdBu_r",
                   width=900, height=600, scale=1, colorbar=False,
                   input_maps=[{"type": "surface", "lh": flat, "rh": flat}])
    img = np.asarray(Image.open(out).convert("RGB"), dtype=float) / 255.0
    brain = img.min(-1) < 0.97
    inside = ndimage.binary_erosion(ndimage.binary_fill_holes(brain), iterations=12)
    return (img.mean(-1) < 0.35) & inside


@pytest.mark.parametrize("mesh", sorted(NVERTS))
def test_very_inflated_surface_draws_its_landmark_sulci(session, tmp_path, mesh):
    none = _lines(session, tmp_path, mesh, {"enabled": False}).sum()
    landmarks = _lines(session, tmp_path, mesh, {"sulci": "landmarks"})
    every = _lines(session, tmp_path, mesh, {"sulci": "all"})
    near_every = ndimage.binary_dilation(every, iterations=3)
    print(f"{mesh}: dark pixels inside the outline: none {none}, landmarks {landmarks.sum()}, "
          f"all {every.sum()}, landmark pixels on an all-sulci line {near_every[landmarks].mean():.2f}")
    assert none < 50, "the flat-painted surface should have no dark pixels of its own"
    # Before sulcal lines a very inflated surface had a few dozen; every sulcus gives thousands.
    assert every.sum() > 1200, f"only {every.sum()} line pixels: the sulci are not drawn"
    # The landmarks are a few thousand pixels at this size, and lie on lines that 'all' draws.
    assert 150 < landmarks.sum() < 0.5 * every.sum()
    assert near_every[landmarks].mean() > 0.9
