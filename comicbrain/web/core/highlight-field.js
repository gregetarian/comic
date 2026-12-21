/**
 * highlight-field.js: the outline and glow around the highlighted part of a surface map. Pure:
 * no THREE, no DOM.
 *
 * A vertex is highlighted when its value passes the highlight threshold. Highlighted vertices
 * that touch form one patch, so a run of neighbouring parcels above threshold is one patch with
 * one outer boundary, and the borders between those parcels are not part of it.
 *
 * highlightField returns a signed distance to that boundary, in mm along the surface: positive
 * inside a patch, negative outside. scene/highlight.js draws the zero crossing as a line of
 * constant pixel width (the same method as the parcel borders, see scene/parcellation.js) and
 * fades a glow over the negative side.
 */

/** 1 where a vertex is highlighted. `values` are the map's per-vertex values; a vertex with no
 *  value (NaN, or its `noData` flag set) or outside `mask` (0 = hidden, for example a masked
 *  medial wall) is never highlighted. With `positiveOnly`, negative values are not either. */
export function highlightMembers(values, { threshold = 0, positiveOnly = false, noData = null, mask = null } = {}) {
    const n = values.length;
    const member = new Uint8Array(n);
    for (let v = 0; v < n; v++) {
        const x = values[v];
        if (x !== x) continue;
        if (noData && noData[v] > 0.5) continue;
        if (mask && mask[v] < 0.5) continue;
        if ((positiveOnly ? x : Math.abs(x)) >= threshold) member[v] = 1;
    }
    return member;
}

/**
 * Signed distance (mm) from each vertex to the boundary of the highlighted patches, positive
 * inside. Returns null when there is no boundary (nothing, or everything, is highlighted).
 *
 * Every mesh edge that joins a highlighted vertex to another one crosses the boundary. Where the
 * map is constant within regions (`stepped`, a parcel table) the crossing is the edge's midpoint,
 * as for the parcel borders, so the outline lies on them. Elsewhere it is where the value,
 * interpolated along the edge, meets the threshold: the place the surface shader stops colouring.
 * Distances then spread outwards along mesh edges up to `maxDist`, and `smoothing` Laplacian
 * passes round the contour (they move the zero crossing by less than a triangle and leave the
 * line's width alone, see smoothFields in parcel-field.js).
 *
 * `adj` is buildAdjacency's result for the mesh; `positions` its xyz array.
 */
export function highlightField(values, adj, positions, {
    threshold = 0, positiveOnly = false, noData = null, mask = null,
    stepped = false, maxDist = 8, smoothing = 4,
} = {}) {
    const { offsets, neighbours } = adj;
    const n = values.length;
    const member = highlightMembers(values, { threshold, positiveOnly, noData, mask });
    let count = 0;
    for (let v = 0; v < n; v++) count += member[v];
    if (count === 0 || count === n) return null;

    const edgeLen = (a, b) => Math.hypot(positions[3 * a] - positions[3 * b],
                                         positions[3 * a + 1] - positions[3 * b + 1],
                                         positions[3 * a + 2] - positions[3 * b + 2]);
    // How far past the threshold a vertex's value lies; only read where the value is usable.
    const excess = (v) => (positiveOnly ? values[v] : Math.abs(values[v])) - threshold;
    const usable = (v) => values[v] === values[v] && !(noData && noData[v] > 0.5) && !(mask && mask[v] < 0.5);

    const dist = new Float32Array(n).fill(maxDist);
    let frontier = [];
    for (let v = 0; v < n; v++) {
        for (let e = offsets[v]; e < offsets[v + 1]; e++) {
            const w = neighbours[e];
            if (member[w] === member[v]) continue;
            // t: the crossing's place along the edge, as a fraction from the highlighted end.
            let t = 0.5;
            if (!stepped && usable(v) && usable(w)) {
                const inV = member[v] ? v : w, outV = member[v] ? w : v;
                const a = excess(inV), b = excess(outV);
                if (a - b > 1e-12) t = Math.min(0.95, Math.max(0.05, a / (a - b)));
            }
            const d = (member[v] ? t : 1 - t) * edgeLen(v, w);
            if (d < dist[v]) dist[v] = d;
        }
        if (dist[v] < maxDist) frontier.push(v);
    }
    const stamp = new Int32Array(n).fill(-1);
    for (let round = 0; frontier.length; round++) {
        const next = [];
        for (const v of frontier) {
            const dv = dist[v];
            for (let e = offsets[v]; e < offsets[v + 1]; e++) {
                const w = neighbours[e];
                if (member[w] !== member[v]) continue;      // each side spreads within itself
                const cand = dv + edgeLen(v, w);
                if (cand < dist[w] && cand < maxDist) {
                    dist[w] = cand;
                    if (stamp[w] !== round) { stamp[w] = round; next.push(w); }
                }
            }
        }
        frontier = next;
    }
    let field = new Float32Array(n);
    for (let v = 0; v < n; v++) field[v] = member[v] ? dist[v] : -dist[v];

    for (let it = 0; it < smoothing; it++) {
        const prev = field;
        field = new Float32Array(n);
        for (let v = 0; v < n; v++) {
            let sum = 0, k = 0;
            for (let e = offsets[v]; e < offsets[v + 1]; e++) { sum += prev[neighbours[e]]; k++; }
            field[v] = k ? prev[v] + 0.5 * (sum / k - prev[v]) : prev[v];
        }
    }
    return field;
}

/** Normalised highlight settings for one overlay: the global `style.highlight` with the overlay's
 *  own `highlight` merged over it. `threshold` null means "the map's display threshold". */
export function highlightStyle(style = {}, i = 0) {
    const g = style.highlight || {};
    const o = (style.overlays && style.overlays[i] && style.overlays[i].highlight) || {};
    const glow = { ...(g.glow || {}), ...(o.glow || {}) };
    const h = { ...g, ...o };
    const color = h.color ?? '#000000';
    return {
        enabled: !!h.enabled,
        threshold: h.threshold ?? null,
        color,
        width: h.width ?? 5,
        opacity: h.opacity ?? 1,
        glow: { radius: Math.max(0, glow.radius ?? 0), color: glow.color ?? color, opacity: glow.opacity ?? 0.6 },
    };
}
