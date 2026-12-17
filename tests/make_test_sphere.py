"""Remake comicbrain/web/test_sphere.nii.gz, the synthetic test map: a sphere of radius 15 mm at the
MNI origin on the 3 mm MNI152 grid, with values falling linearly from 5 at the centre to 0 at the edge."""
from pathlib import Path

import numpy as np
import nibabel as nib

OUT = Path(__file__).resolve().parent.parent / "comicbrain" / "web" / "test_sphere.nii.gz"

# MNI152 3mm grid
voxsize = 3.0
shape = (61, 73, 61)
affine = np.array([
    [-voxsize, 0., 0.,  90.],
    [0., voxsize, 0., -126.],
    [0., 0., voxsize,  -72.],
    [0., 0., 0.,         1.],
])

data = np.zeros(shape, dtype=np.float32)

# Sphere centred at MNI (0, 0, 0)
inv_affine = np.linalg.inv(affine)
center_vox = (inv_affine @ np.array([0., 0., 0., 1.]))[:3]

ii, jj, kk = np.mgrid[:shape[0], :shape[1], :shape[2]]
dist = np.sqrt(
    (ii - center_vox[0])**2 +
    (jj - center_vox[1])**2 +
    (kk - center_vox[2])**2
)

# Sphere radius 15mm = 5 voxels at 3mm
radius_vox = 5.0
mask = dist < radius_vox

# Radial gradient: peak=5 at centre, falls to threshold at edge
data[mask] = 5.0 * (1.0 - dist[mask] / radius_vox)

img = nib.Nifti1Image(data, affine)
nib.save(img, str(OUT))

n_active = mask.sum()
print(f"Sphere: {n_active} voxels, peak={data.max():.1f}, voxsize={voxsize}mm, centre_vox={center_vox}")
