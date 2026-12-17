"""The bundled subcortical meshes (web/data/subcortical/*.glb): smooth, solid, single surfaces,
and the ones comicbrain.subcortical builds from the shipped aseg.

The renderer outlines whatever these surfaces give it. Meshes contoured from barely blurred 1 mm
labels outlined every voxel stair-step as a jagged edge, and the cerebellum, built from its cortex
label alone, was a hollow shell whose cracks drew as feathered strokes."""
import gzip
import json
from pathlib import Path

import numpy as np
import pytest

trimesh = pytest.importorskip("trimesh")   # the [bake] extra

from comicbrain.subcortical import (  # noqa: E402
    LABEL_COLORS, MERGE_LABELS, SUBCORTICAL_LABELS, VALUED_LABELS, extract_structure)

DATA = Path(__file__).resolve().parent.parent / "comicbrain" / "web" / "data"


def _safe(name):
    return name.lower().replace("-", "_").replace(" ", "_")


def _bundled(name):
    return trimesh.load(DATA / "subcortical" / f"{_safe(name)}.glb", force="mesh")


def _aseg():
    meta = json.loads((DATA / "aseg.json").read_text())
    raw = gzip.decompress((DATA / "aseg_uint8.bin.gz").read_bytes())
    return np.frombuffer(raw, dtype=np.uint8).reshape(meta["dims"]), np.array(meta["affine"])


@pytest.mark.parametrize("name", sorted(LABEL_COLORS))
def test_each_structure_is_one_smooth_closed_surface(name):
    m = _bundled(name)
    assert m.is_watertight
    assert len(m.split(only_watertight=False)) == 1           # no detached specks
    assert m.volume > 0                                        # faces wound outwards
    # Folds between neighbouring faces. Stair-stepped voxel surfaces had a fifth of their edges
    # folded past 30 degrees; the smoothed surfaces have a few percent at most.
    folded = np.degrees(m.face_adjacency_angles) > 30
    assert folded.mean() < 0.05, f"{name}: {folded.mean():.3f} of edges folded past 30 degrees"


def test_cerebellum_is_solid_cortex_plus_white_matter():
    aseg, _ = _aseg()
    for label, name in ((8, "L-Cerebellum"), (47, "R-Cerebellum")):
        assert MERGE_LABELS[label]                             # white matter is merged in
        cortex_only = int((aseg == label).sum())               # 1 mm voxels, so mm^3
        with_wm = int(np.isin(aseg, (label, *MERGE_LABELS[label])).sum())
        vol = _bundled(name).volume
        assert vol > 1.1 * cortex_only                         # not the hollow cortex shell
        assert abs(vol - with_wm) < 0.08 * with_wm


@pytest.mark.parametrize("label", [10, 17, 16, 8, 28])   # thalamus, hippocampus, brainstem, cerebellum, ventral DC
def test_bundled_meshes_are_what_extract_structure_builds(label):
    """Re-running the builder on the shipped aseg reproduces the shipped mesh, so a change to the
    builder cannot land without re-baking the assets (and vice versa)."""
    aseg, affine = _aseg()
    built = extract_structure(aseg, affine, label)
    shipped = _bundled({**SUBCORTICAL_LABELS, **VALUED_LABELS}[label])
    assert abs(len(built.vertices) - len(shipped.vertices)) <= 0.01 * len(shipped.vertices)
    assert np.allclose(built.bounds, shipped.bounds, atol=0.25)
    assert abs(built.volume - shipped.volume) < 0.01 * shipped.volume


def test_ventral_dc_is_listed_as_drawn_only_when_valued():
    """The ventral diencephalon has no place in the anatomical glass brain, so scene.json marks it
    `show: valued` and the viewer draws it only while a parcel table gives it a value."""
    scene = json.loads((DATA / "scene.json").read_text())["subcortical"]
    for name in VALUED_LABELS.values():
        assert scene[name]["show"] == "valued"
        assert (DATA / scene[name]["mesh"]).is_file()
    assert not any("show" in v for k, v in scene.items() if k not in VALUED_LABELS.values())
