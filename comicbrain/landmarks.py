"""Landmark sulci for the very inflated display surfaces.

A very inflated surface has its folds opened out, so the viewer draws its cortex lines along the
sulcal fundi (``web/scene/passes.js``, "Sulci on a very inflated surface"). With every sulcus drawn
the surface looks busy, so by default only the outline and two landmarks are kept: the central
sulcus and the lateral (Sylvian) fissure. This module bakes which vertices belong to those sulci,
for both bundled meshes, and the viewer draws fundus lines only there (``style.outline.sulci``,
"landmarks"; "all" draws every sulcus).

The labels come from the Destrieux 2009 atlas on fsaverage (FreeSurfer's ``aparc.a2009s``, as
distributed by TemplateFlow). Its sulcal labels cover each sulcus from bank to bank, so the fundus
lies inside them. Each fs_LR 32k vertex takes the label of the nearest fsaverage vertex on the two
registered spheres (TemplateFlow's fs_LR sphere in fsaverage space, the HCP's fs_LR-to-fsaverage
registration), the usual nearest-neighbour transfer between the two meshes.

Asset layout, one pair of files per mesh (``web/data/landmarks/``):

    <mesh>.json     {mesh, version, nverts, dtype, lh: [off, len], rh: [off, len], codes, source}
    <mesh>.bin.gz   gzip(uint8 lh codes ++ uint8 rh codes)

Codes: 0 none, 1 central sulcus, 2 lateral fissure (its anterior horizontal and vertical rami and
its posterior ramus), 3 circular sulcus of the insula, 4 insula (its short and long gyri, the floor
of the lateral fissure). The viewer draws fundus lines in codes 1 to 3 and keeps the edges of the
temporal and frontal lobes where they overhang code 4.

Run:  python -m comicbrain.landmarks     (maintainer task; needs the [bake] extra and network access)
"""

import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

LANDMARK_VERSION = "destrieux2009-v1"
FSAVERAGE_NVERTS = 163842

# Code -> (name, the Destrieux regions it gathers).
CODES = {
    1: ("central sulcus", ("S_central",)),
    2: ("lateral fissure", ("Lat_Fis-ant-Horizont", "Lat_Fis-ant-Vertical", "Lat_Fis-post")),
    3: ("circular sulcus of the insula",
        ("S_circular_insula_ant", "S_circular_insula_inf", "S_circular_insula_sup")),
    4: ("insula", ("G_insular_short", "G_Ins_lg_and_S_cent_ins")),
}

_TF = "https://templateflow.s3.amazonaws.com/"
SOURCES = {
    "labels": {
        "lh": ("tpl-fsaverage/tpl-fsaverage_hemi-L_den-164k_atlas-Destrieux2009_dseg.label.gii",
               "c7345825e3fcf39c70ad8b54b2b6907779f016c54a0700b11b3a3bc7f78cef77"),
        "rh": ("tpl-fsaverage/tpl-fsaverage_hemi-R_den-164k_atlas-Destrieux2009_dseg.label.gii",
               "10ddd7ae1a198e0bfb7567725ef3f6fc983aa4b9bf08821fc1bbc872405de9c8"),
    },
    "fsaverage_sphere": {
        "lh": ("tpl-fsaverage/tpl-fsaverage_hemi-L_den-164k_sphere.surf.gii",
               "3b9219cb95973baa491f0663562d78c3a1f5cf8d2da87294e3bcabb8bb0ad24c"),
        "rh": ("tpl-fsaverage/tpl-fsaverage_hemi-R_den-164k_sphere.surf.gii",
               "76fdf4066dd52e867e1d768f059caf1342bd4c957b3f016eab5774e9701d30fb"),
    },
    "fslr_sphere": {
        "lh": ("tpl-fsLR/tpl-fsLR_space-fsaverage_hemi-L_den-32k_sphere.surf.gii",
               "31987d139b6cdf1040188d1795bf23c213c57f8e84fb45f2c04823d996b0defc"),
        "rh": ("tpl-fsLR/tpl-fsLR_space-fsaverage_hemi-R_den-32k_sphere.surf.gii",
               "8c1f67fa8fb3024ad3b292be995d5c9bae07dc4dbdd53fbac48e511e1366553d"),
    },
}


def _fetch(path, sha256, source_dir=None):
    """Return the verified bytes of one TemplateFlow file (from `source_dir` when given)."""
    if source_dir is not None:
        raw = (Path(source_dir) / Path(path).name).read_bytes()
    else:
        import urllib.request
        with urllib.request.urlopen(_TF + path, timeout=120) as r:
            raw = r.read()
    got = hashlib.sha256(raw).hexdigest()
    if got != sha256:
        raise ValueError(f"{path}: sha256 {got} does not match the pinned {sha256}")
    return raw


def _gifti(raw):
    import nibabel as nib
    return nib.gifti.GiftiImage.from_bytes(raw)


def _sphere(raw):
    pts = np.asarray(_gifti(raw).get_arrays_from_intent("NIFTI_INTENT_POINTSET")[0].data, float)
    return pts / np.linalg.norm(pts, axis=1, keepdims=True)


def destrieux_codes(raw):
    """Per-vertex landmark codes (uint8) from one hemisphere's Destrieux label GIFTI."""
    g = _gifti(raw)
    labels = np.asarray(g.darrays[0].data).astype(np.int64)
    by_name = {name: key for key, name in g.labeltable.get_labels_as_dict().items()}
    codes = np.zeros(len(labels), np.uint8)
    for code, (_, regions) in CODES.items():
        missing = [r for r in regions if r not in by_name]
        if missing:
            raise ValueError(f"Destrieux label table has no {missing}")
        codes[np.isin(labels, [by_name[r] for r in regions])] = code
    return codes


def transfer(codes, source_sphere, target_sphere):
    """Codes on `target_sphere`'s vertices, each from the nearest `source_sphere` vertex."""
    from scipy.spatial import cKDTree
    _, idx = cKDTree(source_sphere).query(target_sphere, k=1)
    return codes[idx]


def _check_fsaverage(codes, hemi, data_dir):
    """The central sulcus must lie between Comicbrain's own precentral and postcentral gyri (DK68),
    which also confirms that TemplateFlow's fsaverage has the bundled mesh's vertex order."""
    from .parcels import _labels_for_hemi
    meta = json.loads((data_dir / "parcels" / "dk68.json").read_text())
    meta["_atlas_name"] = "dk68"
    dk = _labels_for_hemi(meta, data_dir / "parcels", hemi)
    names = np.array(meta["names"] + ["none"])[np.where(dk < 0, len(meta["names"]), dk)]
    central = np.isin(names[codes == 1], ("precentral", "postcentral")).mean()
    if central < 0.8:
        raise ValueError(f"{hemi}: only {central:.0%} of the central sulcus lies on DK68 pre/postcentral")
    return central


def _bake_one(out, mesh, by_hemi):
    blob, layout = bytearray(), {
        "mesh": mesh, "version": LANDMARK_VERSION, "dtype": "uint8",
        "nverts": int(len(by_hemi["lh"])),
        "codes": {str(c): name for c, (name, _) in CODES.items()},
        "regions": {str(c): list(regions) for c, (_, regions) in CODES.items()},
        "source": {
            "atlas": "Destrieux 2009 (FreeSurfer aparc.a2009s) on fsaverage, from TemplateFlow tpl-fsaverage",
            "transfer": None if mesh == "fsaverage" else
            "nearest fsaverage vertex on TemplateFlow's fs_LR 32k sphere in fsaverage space",
            "files": {k: {h: {"name": Path(p).name, "sha256": s} for h, (p, s) in v.items()}
                      for k, v in SOURCES.items() if mesh != "fsaverage" or k != "fslr_sphere"},
        },
        "license": "FreeSurfer license terms apply to the Destrieux atlas",
    }
    for hemi in ("lh", "rh"):
        off = len(blob)
        blob.extend(np.ascontiguousarray(by_hemi[hemi], np.uint8).tobytes())
        layout[hemi] = [off, len(blob) - off]
    # mtime=0 keeps the archive byte-stable across re-bakes of identical input.
    (out / f"{mesh}.bin.gz").write_bytes(gzip.compress(bytes(blob), 9, mtime=0))
    (out / f"{mesh}.json").write_text(json.dumps(layout, indent=1))


def bake_landmarks(out_dir=None, source_dir=None):
    """Write web/data/landmarks/{fsaverage,fslr32k}.{json,bin.gz} from the pinned TemplateFlow files."""
    from .fslr import FSLR32K, FSLR32K_NVERTS
    data_dir = Path(__file__).resolve().parent / "web" / "data"
    out = (Path(out_dir) if out_dir else data_dir) / "landmarks"
    out.mkdir(parents=True, exist_ok=True)

    fsavg, fslr = {}, {}
    for hemi in ("lh", "rh"):
        codes = destrieux_codes(_fetch(*SOURCES["labels"][hemi], source_dir))
        if len(codes) != FSAVERAGE_NVERTS:
            raise ValueError(f"{hemi}: {len(codes)} Destrieux labels, expected {FSAVERAGE_NVERTS}")
        central = _check_fsaverage(codes, hemi, data_dir)
        src = _sphere(_fetch(*SOURCES["fsaverage_sphere"][hemi], source_dir))
        dst = _sphere(_fetch(*SOURCES["fslr_sphere"][hemi], source_dir))
        if len(src) != FSAVERAGE_NVERTS or len(dst) != FSLR32K_NVERTS:
            raise ValueError(f"{hemi}: sphere sizes {len(src)}, {len(dst)}")
        fsavg[hemi], fslr[hemi] = codes, transfer(codes, src, dst)
        counts = {c: (int((codes == c).sum()), int((fslr[hemi] == c).sum())) for c in CODES}
        print(f"{hemi}: {central:.0%} of the central sulcus on DK68 pre/postcentral; "
              f"vertices per code (fsaverage, fs_LR): {counts}")
    _bake_one(out, "fsaverage", fsavg)
    _bake_one(out, FSLR32K, fslr)
    print(f"Baked landmark sulci -> {out}")
    return out


if __name__ == "__main__":
    bake_landmarks()
