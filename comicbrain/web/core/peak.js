/**
 * peak.js: march parameters for 'peak' colouring (style.voxel.colorBy), pure math shared by
 * the renderer and the tests.
 *
 * The voxel vertex shader (scene/materials.js, PEAK_VERT_PARS) walks from each blob vertex along
 * the line of sight through the overlay's value volume and keeps the strongest value of the
 * blob it starts in. These are the walk's step, its starting grace distance and its step cap,
 * all in world millimetres, from the volume's affine (voxel → mm) and dimensions.
 */

/** Edge lengths (mm) of one voxel: the norms of the affine's first three columns. */
export function voxelSizes(affine) {
    return [0, 1, 2].map((c) => Math.hypot(affine[0][c], affine[1][c], affine[2][c]));
}

/** The shader's loop runs at most this many steps; maxSteps never exceeds it. */
export const PEAK_LOOP_CAP = 640;

/**
 * - step: half the smallest voxel edge, so the walk cannot skip a voxel, but never so fine that
 *   the volume's diagonal needs more than 600 steps;
 * - grace: how far the walk may go before it first meets supra-threshold tissue (1.5 voxels: a
 *   smoothed blob surface lies up to about one voxel outside the voxels it wraps);
 * - maxSteps: enough steps to cross the whole volume.
 */
export function peakMarchParams(affine, dims) {
    const vox = voxelSizes(affine);
    const diag = Math.hypot(dims[0] * vox[0], dims[1] * vox[1], dims[2] * vox[2]);
    const step = Math.max(0.5 * Math.min(...vox), diag / 600);
    return {
        step,
        grace: 1.5 * Math.max(...vox),
        maxSteps: Math.min(PEAK_LOOP_CAP - 1, Math.ceil(diag / step) + 1),
    };
}
