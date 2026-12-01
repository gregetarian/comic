/**
 * presets.js — named layout presets as plain config fragments. Pure.
 *
 * A preset only specifies `layout` (+ optional style tweaks); everything else
 * comes from DEFAULTS via normalizeConfig. The 4-panel default and the legacy
 * 9-panel view are expressed in the SAME vocabulary — no code branches on panel
 * identity, so both render identically in the browser and headlessly.
 */
import { normalizeConfig } from './config-schema.js?v=depth-auto-v3';
import { VIEWS } from './views.js?v=depth-auto-v3';

const cortexVoxel = (hemisphere) => ({ roles: ['cortex', 'voxel'], hemisphere });
// Cortex panels share one world scale so each brain is the same physical size.
const SHARED = { fit: 'shared' };

export const FOUR_PANEL = {
    layout: {
        grid: { rows: 2, cols: 2, rowWeights: [1, 1], colWeights: [1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'), framing: SHARED },
            { id: 'R_lat', title: 'R Lateral', cell: { row: 0, col: 1 }, camera: { plane: 'right_lateral' }, content: cortexVoxel('rh'), framing: SHARED },
            { id: 'L_med', title: 'L Medial',  cell: { row: 1, col: 0 }, camera: { plane: 'left_medial' },   content: cortexVoxel('lh'), framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 1, col: 1 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'), framing: SHARED },
        ],
    },
};

const subcort = (hemi, cats) => ({
    roles: ['anatomy', 'voxel'], hemisphere: hemi, categories: cats,
});

// 8-panel: cortex profile views on top, extras (anterior/dorsal/subcortical)
// below. 2×4 so every panel — including the axial Dorsal — gets a full cell.
export const NINE_PANEL = {
    layout: {
        grid: { rows: 2, cols: 4, rowWeights: [1, 1], colWeights: [1, 1, 1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'), framing: SHARED },
            { id: 'R_lat', title: 'R Lateral', cell: { row: 0, col: 1 }, camera: { plane: 'right_lateral' }, content: cortexVoxel('rh'), framing: SHARED },
            { id: 'L_med', title: 'L Medial',  cell: { row: 0, col: 2 }, camera: { plane: 'left_medial' },   content: cortexVoxel('lh'), framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 0, col: 3 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'), framing: SHARED },
            { id: 'ant',   title: 'Anterior',  cell: { row: 1, col: 0 }, camera: { plane: 'anterior' },      content: cortexVoxel('both'), framing: SHARED },
            { id: 'dor',   title: 'Dorsal',    cell: { row: 1, col: 1 }, camera: { plane: 'dorsal' },        content: cortexVoxel('both'), framing: SHARED },
            { id: 'sub_l', title: 'Subcort L', cell: { row: 1, col: 2 }, camera: { plane: 'left_lateral' },  content: subcort('lh', ['subcort_l', 'cereb_l', 'brainstem']), anatomyOpacity: 0.55 },
            { id: 'sub_r', title: 'Subcort R', cell: { row: 1, col: 3 }, camera: { plane: 'right_lateral' }, content: subcort('rh', ['subcort_r', 'cereb_r', 'brainstem']), anatomyOpacity: 0.55 },
        ],
    },
};

// 6-view montage (2×3): the canonical surface figure — lateral + medial of each
// hemisphere with the axial pair (dorsal/ventral) down the centre column.
export const SIX_VIEW = {
    layout: {
        grid: { rows: 2, cols: 3, rowWeights: [1, 1], colWeights: [1, 1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'),   framing: SHARED },
            { id: 'dor',   title: 'Dorsal',    cell: { row: 0, col: 1 }, camera: { plane: 'dorsal' },        content: cortexVoxel('both'), framing: SHARED },
            { id: 'R_lat', title: 'R Lateral', cell: { row: 0, col: 2 }, camera: { plane: 'right_lateral' }, content: cortexVoxel('rh'),   framing: SHARED },
            { id: 'L_med', title: 'L Medial',  cell: { row: 1, col: 0 }, camera: { plane: 'left_medial' },   content: cortexVoxel('lh'),   framing: SHARED },
            { id: 'ven',   title: 'Ventral',   cell: { row: 1, col: 1 }, camera: { plane: 'ventral' },       content: cortexVoxel('both'), framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 1, col: 2 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'),   framing: SHARED },
        ],
    },
};

// 5-view (2×3 with the centre-bottom cell left empty): the surface montage crowned by
// a single Dorsal view — symmetric L/R, one axial. Cleaner than 6 when Ventral isn't needed.
export const FIVE_VIEW = {
    layout: {
        grid: { rows: 2, cols: 3, rowWeights: [1, 1], colWeights: [1, 1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'),   framing: SHARED },
            { id: 'dor',   title: 'Dorsal',    cell: { row: 0, col: 1 }, camera: { plane: 'dorsal' },        content: cortexVoxel('both'), framing: SHARED },
            { id: 'R_lat', title: 'R Lateral', cell: { row: 0, col: 2 }, camera: { plane: 'right_lateral' }, content: cortexVoxel('rh'),   framing: SHARED },
            { id: 'L_med', title: 'L Medial',  cell: { row: 1, col: 0 }, camera: { plane: 'left_medial' },   content: cortexVoxel('lh'),   framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 1, col: 2 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'),   framing: SHARED },
        ],
    },
};

// Cortex + subcortex (2×3) for a parcel table that also names the 14 aseg structures (e.g.
// Schaefer-1000 + aseg): one hemisphere per row — lateral, medial, then its seven structures.
// The subcortex is seen from medial, turned 30° toward the front and 30° up from below, because
// from the side the putamen hides the pallidum and accumbens. Mirrors
// examples/hc001_1014/cortex_subcortex_6.json.
const subcortOnly = (hemi) => subcort(hemi, [hemi === 'lh' ? 'subcort_l' : 'subcort_r']);
export const CORTEX_SUBCORTEX = {
    layout: {
        grid: { rows: 2, cols: 3, rowWeights: [1, 1], colWeights: [1, 1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'), framing: SHARED },
            { id: 'L_med', title: 'L Medial',  cell: { row: 0, col: 1 }, camera: { plane: 'left_medial' },   content: cortexVoxel('lh'), framing: SHARED },
            { id: 'sub_l', title: 'Subcort L', cell: { row: 0, col: 2 }, camera: { plane: 'left_medial' },   content: subcortOnly('lh'), rotate: { yaw: -30, pitch: -30, roll: 0 } },
            { id: 'R_lat', title: 'R Lateral', cell: { row: 1, col: 0 }, camera: { plane: 'right_lateral' }, content: cortexVoxel('rh'), framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 1, col: 1 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'), framing: SHARED },
            { id: 'sub_r', title: 'Subcort R', cell: { row: 1, col: 2 }, camera: { plane: 'right_medial' },  content: subcortOnly('rh'), rotate: { yaw: 30, pitch: -30, roll: 0 } },
        ],
    },
};

// Overview: one of each canonical view — a lateral, anterior, dorsal, and medial.
export const OVERVIEW = {
    layout: {
        grid: { rows: 2, cols: 2, rowWeights: [1, 1], colWeights: [1, 1] },
        panels: [
            { id: 'L_lat', title: 'L Lateral', cell: { row: 0, col: 0 }, camera: { plane: 'left_lateral' },  content: cortexVoxel('lh'),   framing: SHARED },
            { id: 'ant',   title: 'Anterior',  cell: { row: 0, col: 1 }, camera: { plane: 'anterior' },      content: cortexVoxel('both'), framing: SHARED },
            { id: 'dor',   title: 'Dorsal',    cell: { row: 1, col: 0 }, camera: { plane: 'dorsal' },        content: cortexVoxel('both'), framing: SHARED },
            { id: 'R_med', title: 'R Medial',  cell: { row: 1, col: 1 }, camera: { plane: 'right_medial' },  content: cortexVoxel('rh'),   framing: SHARED },
        ],
    },
};

// Default Free Canvas figure: L + Subcort, R Medial + Subcort (orbited), Anterior, Dorsal in a
// free arrangement. The two profile panels use the cortex + CONTRALATERAL opaque-subcortex views,
// so subcortical and cerebellar signal is visible in the default figure instead of being hidden
// inside the cortex. Authored in the editor; this is the boot default. The `style`
// carries only the global cosmetic look (the per-overlay data styling is left to
// whatever NIfTIs get loaded, so the bundled demo still renders correctly).
export const FREE_DEFAULT = {
    layout: {
        mode: 'free',
        grid: { rows: 2, cols: 4, rowWeights: [1, 1], colWeights: [1, 1, 1, 1] },
        canvas: { w: 1890, h: 676, bgAlpha: 1 },
        panels: [
            { id: 'fc1', framing: { fit: 'auto', margin: 1.04 }, camera: { plane: 'left_lateral' }, content: VIEWS.cortex_subcort_l.content, title: 'L + Subcort (opaque)', view: 'cortex_subcort_l', anatomyOpacity: null, place: { x: 0.2116, y: 0.0710, w: 0.2794, h: 0.4142, z: 0 }, rotate: { yaw: -15.97, pitch: -2.06, roll: 0 } },
            { id: 'fc4', framing: { fit: 'auto', margin: 1.04 }, camera: { plane: 'right_medial' }, content: VIEWS.cortex_subcort_rm.content, title: 'R Medial + Subcort', view: 'cortex_subcort_rm', anatomyOpacity: null, place: { x: 0.2751, y: 0.3432, w: 0.4952, h: 0.6746, z: 3 }, rotate: { yaw: 330, pitch: 0, roll: -30 } },
            { id: 'fc6', framing: { fit: 'auto', margin: 1.04 }, camera: { plane: 'anterior' }, content: { roles: ['cortex', 'voxel'], hemisphere: 'both' }, title: 'Anterior', view: 'anterior', anatomyOpacity: null, place: { x: 0.3640, y: 0, w: 0.3090, h: 0.4852, z: 4 } },
            { id: 'fc7', framing: { fit: 'auto', margin: 1.04 }, camera: { plane: 'dorsal' }, content: { roles: ['cortex', 'voxel'], hemisphere: 'both' }, title: 'Dorsal', view: 'dorsal', anatomyOpacity: null, place: { x: 0.1651, y: 0.4142, w: 0.3945, h: 0.6036, z: 5 } },
        ],
    },
    style: { cortexSurface: 'pial', margin: 0.95, glass: { maxOpacity: 0.09 }, outline: { width: 3.5 } },
};

export const PRESETS = { freeDefault: FREE_DEFAULT, fourPanel: FOUR_PANEL, fiveView: FIVE_VIEW, sixView: SIX_VIEW, ninePanel: NINE_PANEL, overview: OVERVIEW, cortexSubcortex: CORTEX_SUBCORTEX };

// Display order + friendly labels for the in-app Layout picker (built-in presets).
export const PRESET_LABELS = [
    ['freeDefault', 'Free canvas (default)'],
    ['fourPanel', 'Lateral · Medial (4)'],
    ['fiveView', '5-view montage'],
    ['sixView', '6-view montage'],
    ['ninePanel', '8-panel + subcortex'],
    ['overview', 'Overview (4)'],
    ['cortexSubcortex', 'Cortex + subcortex (6)'],
];

/** Resolve a preset name or a raw config object → a normalized config. */
export function resolveConfig(nameOrConfig, overrides = {}) {
    const base = typeof nameOrConfig === 'string'
        ? (PRESETS[nameOrConfig] || (() => { throw new Error(`Unknown preset: ${nameOrConfig}`); })())
        : (nameOrConfig || FOUR_PANEL);
    // merge order: preset, then overrides (overrides win)
    return normalizeConfig(mergeRaw(base, overrides));
}

function mergeRaw(a, b) {
    // shallow-ish merge sufficient for {layout, style} fragments
    return {
        ...a, ...b,
        layout: b.layout ?? a.layout,
        style: { ...(a.style || {}), ...(b.style || {}) },
    };
}
