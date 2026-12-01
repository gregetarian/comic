/**
 * subcortex-colors.js — flat colours for the aseg subcortical meshes from a parcel table. Pure.
 *
 * A cortex + subcortex table (e.g. Schaefer-1000 + the 14 aseg structures) arrives as ONE overlay:
 * the cortex is painted through the surface path and the pipeline records the structure values as
 * meta.subcortexValues. Each structure takes the colour its value has on that overlay's cortex and
 * colour bar — the same colormap, mode, limits and gamma, through the same colorizeValues — so one
 * colour means one value across cortex and subcortex.
 */
import { resolveColormap, colorizeValues, deriveMaxAbs } from './colormap.js?v=atlas-categorical-v1';
import { overlayStyle } from './config-schema.js?v=depth-auto-v3';

/**
 * Colour each structure of the first visible overlay that carries subcortexValues.
 * @returns {{ overlay: number, colors: Map<string, number[]> }} linear-RGB per structure name
 *   (overlay -1 and an empty map when no overlay has subcortical values). A structure below the
 *   overlay's threshold, or negative under positiveOnly, is left out and keeps the anatomical
 *   glass look, as a sub-threshold parcel shows the surface base.
 */
export function subcortexColors(config, metas, colormaps) {
    const colors = new Map();
    const i = metas.findIndex((m, k) => m?.subcortexValues && !config.style.overlays?.[k]?.hidden);
    if (i < 0) return { overlay: -1, colors };
    const meta = metas[i], os = overlayStyle(config, i);
    const { name, mode, divergingMapOnPositive, divergingMapOnNegative } =
        resolveColormap(os, !!meta.diverging, colormaps, !!meta.negativeOnly);
    const cmap = colormaps.get(name) || colormaps.values().next().value;
    const maxAbs = deriveMaxAbs(os.clim, meta.maxAbsValue ?? 1.0);
    const climRange = Array.isArray(os.clim) ? os.clim : null;
    const thr = os.threshold ?? meta.threshold ?? 0;
    const shown = Object.entries(meta.subcortexValues)
        .filter(([, v]) => Math.abs(v) >= thr && !(os.positiveOnly && v < 0));
    const lin = colorizeValues(shown.map(([, v]) => v), cmap, maxAbs, mode, os.gamma,
        divergingMapOnPositive, divergingMapOnNegative, climRange);
    shown.forEach(([s], k) => colors.set(s, [lin[3 * k], lin[3 * k + 1], lin[3 * k + 2]]));
    return { overlay: i, colors };
}
