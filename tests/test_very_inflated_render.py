"""The cortex lines of a very inflated surface, drawn in a headless browser.

A very inflated surface has no folds left, so its lines run along the sulcal fundi. By default
(style.outline.sulci 'landmarks') only the central sulcus and the lateral fissure are drawn; 'all'
draws every sulcus. Each case paints the surface one flat colour, so the only dark pixels well
inside the brain's outline are lines. Run for both bundled meshes: fsaverage, whose very inflated
surface loads on first use, and fs_LR 32k, chosen by the map's vertex count.

The folds left on a very inflated surface (the overhang of the intraparietal sulcus) can hide a
parcel border, so two parcels' colours meet along the fold with no line; that fold then gets a
line in the border lines' style."""
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from scipy import ndimage

NVERTS = {"fsaverage": 163842, "fslr32k": 32492}
ATLAS = "schaefer100_17"
PARCELS = Path(__file__).resolve().parent.parent / "comicbrain" / "web" / "data" / "parcels"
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


def _parcels(session, tmp_path, name, parcellation):
    """A lateral view of a parcel table whose neighbouring parcels have very different colours."""
    names = json.loads((PARCELS / f"{ATLAS}.json").read_text())["names"]
    n = len(names)
    table = tmp_path / "spread.csv"
    table.write_text("region,value\n" + "".join(
        f"{k},{-0.9 + 1.8 * ((i * 37) % n) / (n - 1):.4f}\n" for i, k in enumerate(names)))
    # 3.5 px fold lines: where a landmark sulcus hides a border, the sulcus line marks it, and the
    # default 1 px line is anti-aliased to grey at scale 1, too light to count as a line.
    style = {"cortexSurface": "veryinflated", "colormap": "prism", "clim": [-1, 1], "gamma": 1,
             "positiveOnly": False, "voxel": {"representation": "surface", "clusterMin": 0},
             "parcellation": {"enabled": True, "atlas": ATLAS, **parcellation}, "outline": {"width": 3.5}}
    out = tmp_path / f"{name}.png"
    session.render(None, str(out), layout=LAYOUT, style=style, threshold=1e-9, cmap="prism",
                   width=900, height=600, scale=1, colorbar=False,
                   input_maps=[{"type": "parcel", "path": str(table), "atlas": ATLAS}])
    return np.asarray(Image.open(out).convert("RGB"), dtype=float) / 255.0


def test_every_parcel_border_has_a_line(session, tmp_path):
    if not (PARCELS / f"{ATLAS}.bin.gz").exists():
        pytest.skip(f"{ATLAS} is not baked")
    bare = _parcels(session, tmp_path, "bare", {"opacity": 0})          # colours only
    lined = _parcels(session, tmp_path, "lined", {"color": "#000000"})
    inside = ndimage.binary_erosion(ndimage.binary_fill_holes(bare.min(-1) < 0.97), iterations=6)
    # Where the colour changes across two pixels, away from the cortex lines both renders share.
    lines = ndimage.binary_dilation(bare.max(-1) < 0.3, iterations=3)
    step = np.zeros(bare.shape[:2])
    step[:, :-2] = np.abs(bare[:, 2:] - bare[:, :-2]).max(-1)
    step[:-2] = np.maximum(step[:-2], np.abs(bare[2:] - bare[:-2]).max(-1))
    edges = (step > 0.15) & inside & ~lines
    near_line = ndimage.binary_dilation(lined.max(-1) < 0.3, iterations=3)
    missing = int((edges & ~near_line).sum())
    print(f"colour-edge pixels {edges.sum()}, with a line within 3 px {near_line[edges].mean():.4f}, "
          f"without {missing}")
    assert edges.sum() > 5000, "the parcel colours no longer show their borders"
    # Without the hidden borders about 450 of them (3%) had no line, along the folds.
    assert missing < 100
