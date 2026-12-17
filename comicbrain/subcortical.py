"""Extract subcortical structures from FreeSurfer aseg.mgz via marching cubes."""

import numpy as np
import nibabel as nib
import trimesh
from scipy.ndimage import binary_closing, binary_fill_holes, distance_transform_edt, gaussian_filter
from skimage.measure import marching_cubes
from pathlib import Path


# FreeSurfer aseg label IDs and names for grey matter subcortical structures.
# Excludes: ventricles (4,5,14,15,43,44), white matter (2,41), CSF (24).
SUBCORTICAL_LABELS = {
    10: 'L-Thalamus',
    11: 'L-Caudate',
    12: 'L-Putamen',
    13: 'L-Pallidum',
    17: 'L-Hippocampus',
    18: 'L-Amygdala',
    26: 'L-Accumbens',
    49: 'R-Thalamus',
    50: 'R-Caudate',
    51: 'R-Putamen',
    52: 'R-Pallidum',
    53: 'R-Hippocampus',
    54: 'R-Amygdala',
    58: 'R-Accumbens',
    16: 'Brainstem',
    8:  'L-Cerebellum',
    47: 'R-Cerebellum',
}

# Default colours (RGB 0-1) for each structure
LABEL_COLORS = {
    'L-Thalamus':     (0.55, 0.75, 0.55),
    'R-Thalamus':     (0.55, 0.75, 0.55),
    'L-Caudate':      (0.48, 0.58, 0.82),
    'R-Caudate':      (0.48, 0.58, 0.82),
    'L-Putamen':      (0.82, 0.55, 0.55),
    'R-Putamen':      (0.82, 0.55, 0.55),
    'L-Pallidum':     (0.75, 0.75, 0.50),
    'R-Pallidum':     (0.75, 0.75, 0.50),
    'L-Hippocampus':  (0.85, 0.65, 0.45),
    'R-Hippocampus':  (0.85, 0.65, 0.45),
    'L-Amygdala':     (0.72, 0.52, 0.72),
    'R-Amygdala':     (0.72, 0.52, 0.72),
    'L-Accumbens':    (0.60, 0.80, 0.80),
    'R-Accumbens':    (0.60, 0.80, 0.80),
    'Brainstem':      (0.65, 0.65, 0.65),
    'L-Cerebellum':   (0.80, 0.70, 0.55),
    'R-Cerebellum':   (0.80, 0.70, 0.55),
    'L-VentralDC':    (0.70, 0.56, 0.50),
    'R-VentralDC':    (0.70, 0.56, 0.50),
}

# Structures drawn only while a parcel table gives them a value (scene.json `show: 'valued'`).
# The ventral diencephalon (hypothalamus, mammillary bodies, substantia nigra and nearby tracts)
# is a row in aseg-based models but is not part of the usual glass brain, so it stays hidden
# otherwise. comicbrain.bake.bake_valued_subcortex builds them from the shipped aseg.
VALUED_LABELS = {
    28: 'L-VentralDC',
    60: 'R-VentralDC',
}


def drop_islands(mesh, min_fraction=0.01):
    """Remove detached pieces smaller than `min_fraction` of the largest piece (by face count).

    A few stray voxels of a label become tiny closed surfaces of their own after marching cubes.
    The renderer outlines every closed surface, so each one showed up as a speck or a short
    double stroke beside its structure (one sat inside the medial wall in medial views).
    """
    if len(mesh.faces) == 0:
        return mesh
    labels = trimesh.graph.connected_component_labels(mesh.face_adjacency, node_count=len(mesh.faces))
    sizes = np.bincount(labels)
    keep = sizes[labels] >= min_fraction * sizes.max()
    if keep.all():
        return mesh
    out = mesh.copy()
    out.update_faces(keep)
    out.remove_unreferenced_vertices()
    return out


# Labels merged into a structure before meshing. FreeSurfer labels the cerebellar cortex (8, 47)
# apart from the cerebellar white matter (7, 46). The cortex label alone is a hollow shell, cracked
# wherever the white matter reaches a fissure, and its outline drew as feathered strokes.
MERGE_LABELS = {8: (7,), 47: (46,)}

# Morphological closing radius (voxels) per label. It seals the narrow fissures of the cerebellum,
# whose 1 mm cracks otherwise outline as scattered short strokes; no other structure needs it.
CLOSE_RADIUS = {8: 3, 47: 3}


def _ball(radius):
    r = int(radius)
    z, y, x = np.mgrid[-r:r + 1, -r:r + 1, -r:r + 1]
    return x * x + y * y + z * z <= r * r


def extract_structure(aseg_data, affine, label_id, sigma=1.0, taubin_iterations=10):
    """Extract a single subcortical structure as a smooth, closed surface mesh.

    The voxel mask is turned into a signed distance field (distance to the boundary in voxels,
    negative inside), blurred, and contoured at zero. Blurring a distance field rounds off the
    1 mm stair-steps of the labels without shrinking the structure the way blurring the 0/1 mask
    does. Taubin smoothing then removes the faint terracing marching cubes leaves behind. On the
    old mesh (a blurred mask, sigma 0.5) every stair-step outlined as a jagged edge.

    Parameters
    ----------
    aseg_data : ndarray, shape (X, Y, Z)
        Segmentation volume (integer labels).
    affine : ndarray, shape (4, 4)
        Voxel-to-world affine.
    label_id : int
        FreeSurfer aseg label ID. Labels in MERGE_LABELS[label_id] are meshed with it.
    sigma : float
        Gaussian sigma (voxels) applied to the signed distance field before marching cubes.
    taubin_iterations : int
        Rounds of volume-preserving (Taubin) smoothing applied to the mesh.

    Returns
    -------
    mesh : trimesh.Trimesh or None
        Mesh in world coordinates, or None if label not found.
    """
    mask = np.isin(aseg_data, (label_id, *MERGE_LABELS.get(label_id, ())))
    if mask.sum() < 10:
        return None

    # Work on the structure's bounding box, padded with empty voxels so the closing and the blur
    # never meet the array edge (and the distance transforms stay cheap).
    close_r = CLOSE_RADIUS.get(label_id, 0)
    pad = close_r + int(np.ceil(4 * sigma)) + 2
    idx = np.argwhere(mask)
    lo, hi = idx.min(axis=0), idx.max(axis=0) + 1
    sub = np.pad(mask[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]], pad)
    if close_r:
        sub = binary_closing(sub, structure=_ball(close_r))
    sub = binary_fill_holes(sub)   # a solid body: no inner surfaces around enclosed voxels

    # Signed distance in voxels: positive inside here, so marching_cubes' default ("the object is
    # the higher side") keeps the face winding of the original meshes.
    inside = distance_transform_edt(sub) - distance_transform_edt(~sub)
    field = gaussian_filter(inside.astype(np.float32), sigma=sigma)
    verts, faces, _, _ = marching_cubes(field, level=0.0)
    verts += lo - pad

    # Transform vertices from voxel to world coordinates
    n = verts.shape[0]
    homogeneous = np.hstack([verts, np.ones((n, 1))])
    world_verts = (affine @ homogeneous.T).T[:, :3]

    mesh = drop_islands(trimesh.Trimesh(vertices=world_verts, faces=faces, process=False))
    if taubin_iterations:
        trimesh.smoothing.filter_taubin(mesh, lamb=0.5, nu=0.53, iterations=taubin_iterations)
    return mesh


def extract_all_subcortical(template='fsaverage'):
    """Extract all subcortical structures from the template's aseg.

    Parameters
    ----------
    template : str
        'fsaverage' — uses mne to locate the aseg.mgz.

    Returns
    -------
    structures : dict[str, trimesh.Trimesh]
        Mapping from structure name to mesh.
    colors : dict[str, tuple]
        Mapping from structure name to RGB colour.
    """
    import mne
    fs_dir = Path(mne.datasets.fetch_fsaverage(verbose=False))
    aseg_path = fs_dir / 'mri' / 'aseg.mgz'
    if not aseg_path.exists():
        aseg_path = fs_dir / 'fsaverage' / 'mri' / 'aseg.mgz'

    if not aseg_path.exists():
        # fsaverage from mne doesn't always ship aseg.mgz
        # Return empty if not available
        return {}, LABEL_COLORS

    img = nib.load(str(aseg_path))
    data = np.asarray(img.dataobj)
    affine = img.affine

    structures = {}
    for label_id, name in SUBCORTICAL_LABELS.items():
        mesh = extract_structure(data, affine, label_id)
        if mesh is not None:
            structures[name] = mesh

    return structures, LABEL_COLORS
