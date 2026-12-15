/**
 * parcel-field.js — parcellation boundary maths on a triangle mesh. Pure: no THREE, no DOM.
 *
 * Turns a per-vertex integer label field into a per-vertex distance-to-boundary field, which
 * scene/parcellation.js then renders as an analytically anti-aliased line (see that file for why
 * a distance field rather than a screen-space label-edge filter).
 */

/**
 * Vertex adjacency in CSR form from a triangle index buffer.
 * Duplicate entries are left in: relaxing the same edge twice is idempotent, and deduplicating
 * ~2M entries costs more than the duplicates do.
 */
export function buildAdjacency(index, nVerts) {
    const offsets = new Uint32Array(nVerts + 1);
    for (let i = 0; i < index.length; i++) offsets[index[i] + 1] += 2;   // 2 co-triangle neighbours
    for (let i = 0; i < nVerts; i++) offsets[i + 1] += offsets[i];
    const cursor = offsets.slice(0, nVerts);
    const neighbours = new Uint32Array(offsets[nVerts]);
    const push = (a, b) => { neighbours[cursor[a]++] = b; };
    for (let t = 0; t < index.length; t += 3) {
        const a = index[t], b = index[t + 1], c = index[t + 2];
        push(a, b); push(a, c); push(b, a); push(b, c); push(c, a); push(c, b);
    }
    return { offsets, neighbours };
}

/** Number of bit-planes packed into the border attribute — so up to 2^4 = 16 parcel colours. */
export const PLANES = 4;

/**
 * Greedy proper colouring of the parcel adjacency graph (parcels that share an edge get
 * different colours). The medial wall participates as one extra virtual parcel at index
 * `nParcels`, so the ring around it is coloured like any other boundary.
 *
 * Why colour at all: a signed distance field is what places a boundary sub-triangle accurately,
 * and a sign needs a two-way split. A partition into many parcels has no global inside/outside —
 * but a proper colouring does: for each BIT of the colour, "bit set" vs "bit clear" is a genuine
 * two-way split, and any two adjacent parcels differ in at least one bit, so every boundary is
 * captured by at least one bit-plane. Surface parcellations are near-planar and greedy needs only
 * a handful of colours in practice; 16 is a large margin.
 */
export function colorParcels(labels, adj, nParcels) {
    const { offsets, neighbours } = adj;
    const wall = nParcels;                       // virtual parcel for label -1
    const idx = (v) => (labels[v] < 0 ? wall : labels[v]);
    const nbrs = Array.from({ length: nParcels + 1 }, () => new Set());
    for (let v = 0; v < labels.length; v++) {
        const a = idx(v);
        for (let e = offsets[v]; e < offsets[v + 1]; e++) {
            const b = idx(neighbours[e]);
            if (a !== b) { nbrs[a].add(b); nbrs[b].add(a); }
        }
    }
    // Welsh–Powell ordering (highest degree first) keeps the colour count low.
    const order = [...nbrs.keys()].sort((p, q) => nbrs[q].size - nbrs[p].size);
    const colour = new Int32Array(nParcels + 1).fill(-1);
    for (const p of order) {
        const used = new Set();
        for (const q of nbrs[p]) if (colour[q] >= 0) used.add(colour[q]);
        let c = 0;
        while (used.has(c)) c++;
        colour[p] = c;
    }
    const nColours = Math.max(...colour) + 1;
    if (nColours > (1 << PLANES))
        throw new Error(`parcellation needs ${nColours} colours, only ${1 << PLANES} are packable`);
    return colour;
}

/**
 * SIGNED distance fields, one per bit-plane, packed as PLANES floats per vertex.
 *
 * For bit b the surface splits in two: parcels whose colour has bit b set, and the rest. Every
 * edge joining the two sides is an interface, taken to cross at the midpoint, so its endpoints are
 * seeded at ±half the edge length — POSITIVE on the bit-set side, negative on the other. Magnitude
 * then propagates outward exactly as an unsigned field would, each vertex keeping the sign of its
 * own side.
 *
 * The sign is the whole point. Seeding both endpoints positive (the obvious unsigned reading) makes
 * the linear interpolant across the interface a plateau at ~½ edge: it never reaches zero, so the
 * line renders as a faint edge-length-dependent smudge. Forcing the zero onto the vertices instead
 * fixes the opacity but quantises the line to the mesh, which is what made the borders staircase.
 * Signed, the interpolant runs +½e → −½e and crosses zero exactly at the interface — anywhere
 * inside a triangle — so the rendered contour is smooth and sub-triangle accurate.
 *
 * Unused planes are filled with `maxDist` and are inert: their screen gradient is 0, so the shader
 * maps them to an effectively infinite pixel distance and they never draw.
 */
export function signedBoundaryFields(labels, adj, positions, colour, nParcels,
                                     { includeWall = true, maxDist = 8 } = {}) {
    const { offsets, neighbours } = adj;
    const n = labels.length;
    const wall = nParcels;
    const out = new Float32Array(n * PLANES).fill(maxDist);
    const edgeLen = (a, b) => Math.hypot(positions[3 * a] - positions[3 * b],
                                         positions[3 * a + 1] - positions[3 * b + 1],
                                         positions[3 * a + 2] - positions[3 * b + 2]);
    const active = (v) => includeWall || labels[v] >= 0;
    const bitOf = (v, b) => ((colour[labels[v] < 0 ? wall : labels[v]] >> b) & 1);

    for (let b = 0; b < PLANES; b++) {
        const dist = new Float32Array(n).fill(maxDist);
        let frontier = [];
        for (let v = 0; v < n; v++) {
            if (!active(v)) continue;
            const sv = bitOf(v, b);
            for (let e = offsets[v]; e < offsets[v + 1]; e++) {
                const w = neighbours[e];
                if (!active(w) || bitOf(w, b) === sv) continue;
                const half = 0.5 * edgeLen(v, w);
                if (half < dist[v]) dist[v] = half;
            }
            if (dist[v] < maxDist) frontier.push(v);
        }
        while (frontier.length) {
            const next = [];
            const queued = new Uint8Array(n);
            for (const v of frontier) {
                const dv = dist[v];
                for (let e = offsets[v]; e < offsets[v + 1]; e++) {
                    const w = neighbours[e];
                    if (!active(w)) continue;
                    const cand = dv + edgeLen(v, w);
                    if (cand < dist[w] && cand < maxDist) {
                        dist[w] = cand;
                        if (!queued[w]) { queued[w] = 1; next.push(w); }
                    }
                }
            }
            frontier = next;
        }
        for (let v = 0; v < n; v++) {
            if (!active(v)) continue;
            out[v * PLANES + b] = bitOf(v, b) ? dist[v] : -dist[v];
        }
    }
    return out;
}

/**
 * Laplacian-smooth the packed signed fields in place, which smooths the rendered CONTOUR.
 *
 * An atlas boundary is quantised to vertices, so even a perfectly placed sub-triangle contour
 * still zigzags at the ~1 mm mesh scale. Majority-vote relabelling cannot fix that — it moves
 * vertices between parcels but the boundary stays a vertex-to-vertex staircase. Smoothing the
 * signed field does: the zero level set of a smoothed field is a smoothed curve, free to sit
 * anywhere inside a triangle.
 *
 * Line WIDTH is unaffected. The shader measures |s| / |∇s|, which is invariant to any local
 * rescaling of s — so flattening the field near the zero crossing moves the contour without
 * thinning the stroke.
 *
 * Deliberately a fixed, modest amount rather than a user parameter: heavy smoothing pulls the
 * contour toward the average of its neighbourhood, which would shrink small parcels.
 */
export function smoothFields(fields, adj, iterations, active, lambda = 0.5) {
    const { offsets, neighbours } = adj;
    const n = fields.length / PLANES;
    for (let it = 0; it < iterations; it++) {
        const prev = fields.slice();
        for (let v = 0; v < n; v++) {
            if (active && !active[v]) continue;
            let k = 0;
            const sum = [0, 0, 0, 0];
            for (let e = offsets[v]; e < offsets[v + 1]; e++) {
                const w = neighbours[e];
                if (active && !active[w]) continue;
                for (let b = 0; b < PLANES; b++) sum[b] += prev[w * PLANES + b];
                k++;
            }
            if (!k) continue;
            for (let b = 0; b < PLANES; b++) {
                const i = v * PLANES + b;
                fields[i] = prev[i] + lambda * (sum[b] / k - prev[i]);
            }
        }
    }
    return fields;
}

/**
 * Crisp parcel colours: the regions each vertex's triangles can show.
 *
 * A map that is constant within every region (a parcel table, see regionConstant) is drawn with
 * crisp edges. Each fragment takes the colour of the region it lies in according to the smoothed
 * bit-plane fields that also draw the border lines (signedBoundaryFields), instead of a blend of
 * its triangle's three vertex colours. A blend spreads the change of colour across a whole
 * triangle, and the smoothed line cuts across those triangles, so it showed as small teeth on
 * either side of the line.
 *
 * A fragment shader sees per-vertex data from one corner of its triangle only (the provoking
 * vertex, through flat varyings), so every vertex lists the regions of its closed one-ring: its
 * own region first, then up to two more. Every corner of a triangle that touches the vertex lies in
 * that ring, so the list holds every region the triangle can show. The shader identifies each
 * candidate by its colour code and picks the one whose code the fragment's field signs violate
 * least (scene/materials.js, CRISP_FRAG_PARS).
 *
 * Returns { cand, info, wall }. `cand` holds three region indices per vertex (-1 for none; the
 * wall is region nParcels). `info` packs, per vertex, the candidate count (bits 0 and 1), the
 * three colour codes (4 bits each, from bit 2) and three wall flags (bits 14 to 16); it stays
 * below 2^17, so it is exact in a float32. A count of 0 keeps the per-vertex blend: the ring holds
 * more than three regions, two of its regions share a colour (the fields cannot tell them apart),
 * or it touches a wall that is left out of the fields (includeWall false).
 */
export function ringCandidates(labels, adj, colour, nParcels, { includeWall = true } = {}) {
    const { offsets, neighbours } = adj;
    const n = labels.length;
    const wall = nParcels;
    const region = (v) => (labels[v] < 0 ? wall : labels[v]);
    const cand = new Int32Array(3 * n).fill(-1);
    const info = new Float32Array(n);
    const ring = [];
    for (let v = 0; v < n; v++) {
        ring.length = 0;
        ring.push(region(v));
        let ok = true;
        for (let e = offsets[v]; e < offsets[v + 1] && ok; e++) {
            const r = region(neighbours[e]);
            if (ring.includes(r)) continue;
            if (ring.length === 3) ok = false;
            else ring.push(r);
        }
        if (ok && ring.length > 1) {
            if (!includeWall && ring.includes(wall)) ok = false;
            else if (new Set(ring.map((r) => colour[r])).size !== ring.length) ok = false;
        }
        if (!ok) continue;
        let packed = ring.length;
        for (let k = 0; k < ring.length; k++) {
            cand[3 * v + k] = ring[k];
            packed += colour[ring[k]] << (2 + 4 * k);
            if (ring[k] === wall) packed += 1 << (14 + k);
        }
        info[v] = packed;
    }
    return { cand, info, wall };
}

/** True when `values` is constant within every region of `labels` (the wall, label < 0, counts as
 *  one region), so the map can be drawn with crisp parcel edges. NaN counts as equal to NaN. */
export function regionConstant(values, labels) {
    if (!values || values.length !== labels.length) return false;
    let maxLabel = -1;
    for (let v = 0; v < labels.length; v++) if (labels[v] > maxLabel) maxLabel = labels[v];
    const seen = new Uint8Array(maxLabel + 2);
    const first = new Float64Array(maxLabel + 2);
    for (let v = 0; v < labels.length; v++) {
        const r = labels[v] < 0 ? maxLabel + 1 : labels[v];
        const x = values[v];
        if (!seen[r]) { seen[r] = 1; first[r] = x; continue; }
        const y = first[r];
        if (x !== y && !(x !== x && y !== y)) return false;
    }
    return true;
}

/**
 * Write each vertex's three candidate colours (rgb) and values (see ringCandidates) into
 * `outs[0..2]`, four floats per vertex. A region's colour and value are read from one of its own
 * vertices: the map is constant within regions (regionConstant), so any vertex will do. A region
 * with no data (its `noData` flag set, or a NaN value) gets the colour (-1, -1, -1) and the value
 * 0, which the shader reads as "draw the no-data grey"; no NaN ever reaches the GPU. An empty slot
 * is all zeros.
 */
export function fillCrispCandidates(cands, labels, colours, values, outs, noData = null) {
    const { cand, wall } = cands;
    const rep = new Int32Array(wall + 1).fill(-1);
    for (let v = 0; v < labels.length; v++) {
        const r = labels[v] < 0 ? wall : labels[v];
        if (rep[r] < 0) rep[r] = v;
    }
    for (let v = 0; v < labels.length; v++) {
        for (let k = 0; k < 3; k++) {
            const out = outs[k], i = 4 * v, r = cand[3 * v + k];
            const s = r >= 0 ? rep[r] : -1;
            if (s < 0) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
            const x = values[s];
            if ((noData && noData[s] > 0.5) || x !== x) {
                out[i] = out[i + 1] = out[i + 2] = -1; out[i + 3] = 0;
                continue;
            }
            out[i] = colours[3 * s]; out[i + 1] = colours[3 * s + 1]; out[i + 2] = colours[3 * s + 2];
            out[i + 3] = x;
        }
    }
}
