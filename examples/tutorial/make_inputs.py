"""Derive the tutorial's surface and parcel inputs from the bundled Neurosynth demo volumes.

Comicbrain ships four MNI152 volumes (comicbrain/web/data/defaults/). The tutorial also needs one input
of every other kind Comicbrain reads, so this script samples those volumes onto the bundled meshes:

    inputs/faces.nii.gz, language.nii.gz, default_network.nii.gz   copies of the bundled volumes
    inputs/lh.default_network.func.gii, rh.…                       fsaverage, 163,842 vertices each
    inputs/default_network_dk68.csv                                mean per Desikan-Killiany region
    inputs/language.dscalar.nii                                    HCP fs_LR 32k CIFTI; the medial
                                                                   wall is left out of the file

These are illustrations of the file formats, not analyses: a volume sampled at surface vertices
is not a surface-based estimate. Needs network access once, for the fs_LR medial-wall labels.

Run:  python examples/tutorial/make_inputs.py
"""
import gzip
import json
import shutil
import urllib.request
from pathlib import Path

import nibabel as nib
import numpy as np
from nibabel import cifti2
from scipy import ndimage

from comicbrain import parcels

HERE = Path(__file__).resolve().parent
DATA = HERE.parent.parent / "comicbrain" / "web" / "data"
OUT = HERE / "inputs"

_TF = "https://templateflow.s3.amazonaws.com/tpl-fsLR/"
# 1 = cortex, 0 = medial wall, per fs_LR 32k vertex. TemplateFlow has re-encoded these files
# without changing their labels, so they are checked by content: the number of cortical vertices
# is the standard fs_LR 32k grayordinate count for each hemisphere.
MEDIAL_WALL = {
    "lh": ("tpl-fsLR_hemi-L_den-32k_desc-nomedialwall_dparc.label.gii", 29696),
    "rh": ("tpl-fsLR_hemi-R_den-32k_desc-nomedialwall_dparc.label.gii", 29716),
}


def _sidecar(stem):
    layout = json.loads((DATA / f"{stem}.json").read_text())
    raw = gzip.decompress((DATA / f"{stem}.bin.gz").read_bytes())

    def arr(hemi, key, dtype=np.float32, cols=3):
        off, n = layout[hemi][key]
        return np.frombuffer(raw[off:off + n], dtype).reshape(-1, cols)
    return layout, arr


def _sample(img, world):
    """Trilinear sample of a volume at world (mm) coordinates."""
    ijk = nib.affines.apply_affine(np.linalg.inv(img.affine), world)
    return ndimage.map_coordinates(np.asarray(img.dataobj, np.float32), ijk.T, order=1,
                                   mode="constant", cval=0.0).astype(np.float32)


def _gifti(path, values):
    arr = nib.gifti.GiftiDataArray(np.asarray(values, np.float32), intent="NIFTI_INTENT_NONE",
                                   datatype="NIFTI_TYPE_FLOAT32")
    nib.save(nib.gifti.GiftiImage(darrays=[arr]), str(path))


def main():
    OUT.mkdir(exist_ok=True)
    for name in ("faces", "language", "default_network"):
        shutil.copy2(DATA / "defaults" / f"{name}.nii.gz", OUT / f"{name}.nii.gz")

    # fsaverage: average six samples from the pial surface inward to the white surface.
    dmn = nib.load(str(OUT / "default_network.nii.gz"))
    _, fsavg = _sidecar("cortex_surface")
    on_fsaverage = {}
    for hemi in ("lh", "rh"):
        pial, inward = fsavg(hemi, "pial"), fsavg(hemi, "inward")
        on_fsaverage[hemi] = np.mean([_sample(dmn, pial + f * inward) for f in np.linspace(0, 1, 6)], axis=0)
        _gifti(OUT / f"{hemi}.default_network.func.gii", on_fsaverage[hemi])

    # Desikan-Killiany: the mean of those vertex values within each of the 68 regions.
    atlas = json.loads((DATA / "parcels" / "dk68.json").read_text())
    rows = ["region,value"]
    for hemi in ("lh", "rh"):
        labels = parcels._labels_for_hemi(atlas, DATA / "parcels", hemi)
        for index, (name, region_hemi) in enumerate(zip(atlas["names"], atlas["hemis"])):
            if region_hemi == hemi:
                rows.append(f"{hemi}_{name},{on_fsaverage[hemi][labels == index].mean():.4f}")
    (OUT / "default_network_dk68.csv").write_text("\n".join(rows) + "\n")

    # fs_LR 32k: one sample at each midthickness vertex; medial-wall vertices are not stored.
    language = nib.load(str(OUT / "language.nii.gz"))
    layout, fslr = _sidecar("fslr32k/cortex")
    models, values = [], []
    for hemi, structure in (("lh", "CIFTI_STRUCTURE_CORTEX_LEFT"), ("rh", "CIFTI_STRUCTURE_CORTEX_RIGHT")):
        name, n_cortex = MEDIAL_WALL[hemi]
        with urllib.request.urlopen(_TF + name, timeout=120) as response:
            mask = nib.gifti.GiftiImage.from_bytes(response.read()).darrays[0].data
        cortex = np.flatnonzero(mask > 0)
        if len(mask) != layout[hemi]["nverts"] or len(cortex) != n_cortex:
            raise ValueError(f"{name}: expected {n_cortex} cortical vertices, found {len(cortex)}")
        models.append(cifti2.BrainModelAxis.from_surface(cortex, layout[hemi]["nverts"], name=structure))
        values.append(_sample(language, fslr(hemi, "pial"))[cortex])
    image = cifti2.Cifti2Image(np.concatenate(values)[None, :],
                               header=(cifti2.ScalarAxis(["language"]), models[0] + models[1]))
    nib.save(image, str(OUT / "language.dscalar.nii"))
    print("Wrote", ", ".join(sorted(p.name for p in OUT.iterdir())))


if __name__ == "__main__":
    main()
