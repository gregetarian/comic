"""The very inflated fsaverage display surface (cortex_{lh,rh}_veryinflated.glb) and the landmark
sulci its lines keep to (web/data/landmarks/, comicbrain/landmarks.py).

The bundled files are read directly, with no browser and no trimesh: the surface keeps the pial
surface's triangles, its centre and its size, and its shape matches the fs_LR very inflated surface,
as measured by the isoperimetric ratio area / volume^(2/3) (a sphere has the smallest, 4.84; the
more folded a surface, the larger). The landmark labels sit where the anatomy says they should on
both meshes. test_very_inflated_render.py draws the lines."""
import gzip
import json
import struct
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "comicbrain" / "web" / "data"
COMPONENTS = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}
WIDTHS = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}


def _glb(path):
    """(vertices (n, 3), faces (m, 3)) of the first mesh in a binary glTF file."""
    raw = path.read_bytes()
    assert raw[:4] == b"glTF"
    jlen, = struct.unpack_from("<I", raw, 12)
    gltf = json.loads(raw[20:20 + jlen])
    blen, = struct.unpack_from("<I", raw, 20 + jlen)
    binary = raw[28 + jlen:28 + jlen + blen]

    def accessor(i):
        acc = gltf["accessors"][i]
        view = gltf["bufferViews"][acc["bufferView"]]
        width = WIDTHS[acc["type"]]
        assert view.get("byteStride") in (None, width * np.dtype(COMPONENTS[acc["componentType"]]).itemsize)
        arr = np.frombuffer(binary, COMPONENTS[acc["componentType"]], count=acc["count"] * width,
                            offset=view.get("byteOffset", 0) + acc.get("byteOffset", 0))
        return arr.reshape(acc["count"], width)

    prim = gltf["meshes"][0]["primitives"][0]
    return accessor(prim["attributes"]["POSITION"]).astype(float), accessor(prim["indices"]).reshape(-1, 3)


def _iq(v, f):
    """Surface area over volume^(2/3) of a closed triangle mesh."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()
    volume = abs(np.einsum("ij,ij->i", a, np.cross(b, c)).sum()) / 6
    return area / volume ** (2 / 3)


def _fslr(key):
    layout = json.loads((DATA / "fslr32k" / "cortex.json").read_text())
    raw = gzip.decompress((DATA / "fslr32k" / "cortex.bin.gz").read_bytes())
    out = {}
    for hemi in ("lh", "rh"):
        off, ln = layout[hemi]["faces"]
        faces = np.frombuffer(raw[off:off + ln], np.uint32).reshape(-1, 3)
        off, ln = layout[hemi][key]
        out[hemi] = (np.frombuffer(raw[off:off + ln], np.float32).reshape(-1, 3).astype(float), faces)
    return out


def test_scene_lists_the_surface():
    scene = json.loads((DATA / "scene.json").read_text())
    files = scene["templateBundle"]["surfaces"]["veryinflated"]
    for hemi in ("lh", "rh"):
        assert files[hemi] == f"cortex_{hemi}_veryinflated.glb"
        assert scene["cortex"][hemi]["surfaces"]["veryinflated"] == files[hemi]
        assert (DATA / files[hemi]).is_file()


@pytest.mark.parametrize("hemi", ["lh", "rh"])
def test_same_mesh_centre_and_size_as_the_pial_surface(hemi):
    pial, pial_faces = _glb(DATA / f"cortex_{hemi}.glb")
    very, very_faces = _glb(DATA / f"cortex_{hemi}_veryinflated.glb")
    assert very.shape == pial.shape and np.array_equal(very_faces, pial_faces)
    # Rescaled about the centroid after smoothing, so it stays in place in MNI space.
    assert np.linalg.norm(very.mean(0) - pial.mean(0)) < 0.5
    r_pial = np.linalg.norm(pial - pial.mean(0), axis=1).mean()
    r_very = np.linalg.norm(very - very.mean(0), axis=1).mean()
    assert abs(r_very / r_pial - 1) < 0.01


@pytest.mark.parametrize("hemi", ["lh", "rh"])
def test_shape_matches_the_fslr_very_inflated_surface(hemi):
    fs = _iq(*_glb(DATA / f"cortex_{hemi}_veryinflated.glb"))
    lr = _iq(*_fslr("veryinflated")[hemi])
    inflated = _iq(*_glb(DATA / f"cortex_{hemi}_inflated.glb"))
    print(f"{hemi}: fsaverage very inflated {fs:.2f}, fs_LR very inflated {lr:.2f}, fsaverage inflated {inflated:.2f}")
    assert abs(fs / lr - 1) < 0.03
    assert fs < inflated - 1.5          # well past the (slightly) inflated surface


# ---- Landmarks: the central sulcus, the lateral fissure and the insula ----------------------------

LANDMARK_NVERTS = {"fsaverage": 163842, "fslr32k": 32492}


def _landmarks(mesh):
    meta = json.loads((DATA / "landmarks" / f"{mesh}.json").read_text())
    raw = gzip.decompress((DATA / "landmarks" / f"{mesh}.bin.gz").read_bytes())
    return meta, {h: np.frombuffer(raw[meta[h][0]:meta[h][0] + meta[h][1]], np.uint8) for h in ("lh", "rh")}


@pytest.mark.parametrize("mesh", sorted(LANDMARK_NVERTS))
def test_landmark_labels_cover_each_sulcus(mesh):
    meta, codes = _landmarks(mesh)
    assert meta["mesh"] == mesh and meta["nverts"] == LANDMARK_NVERTS[mesh]
    assert set(meta["codes"]) == {"1", "2", "3", "4"}
    for hemi, c in codes.items():
        assert len(c) == LANDMARK_NVERTS[mesh] and set(np.unique(c)) == {0, 1, 2, 3, 4}
        # The central sulcus is about 3% of a hemisphere's vertices, the lateral fissure about 2%,
        # the circular sulcus of the insula about 3.5% and the insula's own gyri about 1%.
        assert 0.02 < (c == 1).mean() < 0.045, hemi
        assert 0.01 < (c == 2).mean() < 0.03, hemi
        assert 0.02 < (c == 3).mean() < 0.05, hemi
        assert 0.005 < (c == 4).mean() < 0.02, hemi


@pytest.mark.parametrize("hemi", ["lh", "rh"])
def test_central_sulcus_lies_between_the_precentral_and_postcentral_gyri(hemi):
    """Against Comicbrain's own DK68 labels, which also checks that the atlas has the bundled mesh's
    vertex order."""
    from comicbrain.parcels import _labels_for_hemi
    meta = json.loads((DATA / "parcels" / "dk68.json").read_text())
    meta["_atlas_name"] = "dk68"
    dk = _labels_for_hemi(meta, DATA / "parcels", hemi)
    central = _landmarks("fsaverage")[1][hemi] == 1
    names = np.asarray(meta["names"])[dk[central & (dk >= 0)]]
    assert np.isin(names, ("precentral", "postcentral")).mean() > 0.95


@pytest.mark.parametrize("hemi", ["lh", "rh"])
def test_fslr_landmarks_sit_on_the_fsaverage_ones(hemi):
    """Each fs_LR landmark vertex (on the midthickness) lies within a few mm of the same sulcus on
    fsaverage (on the pial surface, so about a millimetre apart even when perfectly placed)."""
    from scipy.spatial import cKDTree
    fsavg, fslr = _landmarks("fsaverage")[1][hemi], _landmarks("fslr32k")[1][hemi]
    pial = _glb(DATA / f"cortex_{hemi}.glb")[0]
    mid = _fslr("pial")[hemi][0]
    for code in (1, 2, 3):
        d, _ = cKDTree(pial[fsavg == code]).query(mid[fslr == code])
        assert np.median(d) < 2.0 and np.percentile(d, 95) < 4.0, (code, np.median(d))
