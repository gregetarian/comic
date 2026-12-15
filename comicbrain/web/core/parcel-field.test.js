import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdjacency, colorParcels, signedBoundaryFields, smoothFields, PLANES,
    ringCandidates, regionConstant, fillCrispCandidates } from './parcel-field.js';

/** A flat W×H vertex grid split into two triangles per cell — a mesh with known geometry, so the
 *  distances below are checkable by hand (unit spacing ⇒ 1 mm per step). */
function grid(W, H) {
    const positions = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = y * W + x;
        positions[3 * v] = x; positions[3 * v + 1] = y; positions[3 * v + 2] = 0;
    }
    const index = [];
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        const a = y * W + x, b = a + 1, c = a + W, d = c + 1;
        index.push(a, b, c, b, d, c);
    }
    return { positions, index: new Uint32Array(index), n: W * H };
}

/** Vertical split of a W×H grid at column `col`; everything right of it gets label 1. */
function split(n, W, col, right = 1, left = 0) {
    const labels = new Int16Array(n);
    for (let v = 0; v < n; v++) labels[v] = (v % W) >= col ? right : left;
    return labels;
}

test('buildAdjacency is symmetric and covers every triangle edge', () => {
    const { index, n } = grid(4, 4);
    const { offsets, neighbours } = buildAdjacency(index, n);
    const set = (v) => new Set(neighbours.slice(offsets[v], offsets[v + 1]));
    for (let v = 0; v < n; v++) for (const w of set(v)) assert.ok(set(w).has(v), `${w}->${v} missing`);
    // corner 0 lies only in triangle (0,1,4) — the diagonal misses it; an interior vertex has 6
    assert.deepEqual([...set(0)].sort((a, b) => a - b), [1, 4]);
    assert.equal(set(5).size, 6);
});

test('colorParcels gives adjacent parcels different colours, wall included', () => {
    const { index, n } = grid(9, 5);
    const adj = buildAdjacency(index, n);
    // three vertical stripes + a medial wall stripe, so every pair of neighbours must differ
    const labels = new Int16Array(n);
    for (let v = 0; v < n; v++) {
        const x = v % 9;
        labels[v] = x < 2 ? 0 : x < 4 ? 1 : x < 6 ? 2 : -1;
    }
    const colour = colorParcels(labels, adj, 3);
    const { offsets, neighbours } = adj;
    const idx = (v) => (labels[v] < 0 ? 3 : labels[v]);
    for (let v = 0; v < n; v++) for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const w = neighbours[e];
        if (idx(v) !== idx(w)) assert.notEqual(colour[idx(v)], colour[idx(w)], `${idx(v)}/${idx(w)}`);
    }
    assert.equal(colour.length, 4, 'one entry per parcel plus the virtual wall parcel');
});

test('signed fields change sign across a boundary — the property that places it sub-triangle', () => {
    const W = 6, { positions, index, n } = grid(W, 6);
    const labels = split(n, W, 3);
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 2);
    const f = signedBoundaryFields(labels, adj, positions, colour, 2, { maxDist: 8 });
    // find the plane that separates these two parcels (they differ in at least one colour bit)
    const b = [0, 1, 2, 3].find((i) => ((colour[0] >> i) & 1) !== ((colour[1] >> i) & 1));
    assert.notEqual(b, undefined, 'a proper colouring must separate them in some bit-plane');
    const at = (x, y) => f[(y * W + x) * PLANES + b];
    // opposite signs on the two sides, equal magnitude = half the 1 mm edge → zero at the midpoint
    assert.ok(at(2, 2) * at(3, 2) < 0, 'sign flips across the interface');
    assert.equal(Math.abs(at(2, 2)), 0.5);
    assert.equal(Math.abs(at(3, 2)), 0.5);
    // and the magnitude grows by one unit per column away from the interface
    assert.equal(Math.abs(at(1, 2)), 1.5);
    assert.equal(Math.abs(at(0, 2)), 2.5);
});

test('unused planes stay constant so they can never draw a line', () => {
    const W = 6, { positions, index, n } = grid(W, 6);
    const labels = split(n, W, 3);
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 2);
    const f = signedBoundaryFields(labels, adj, positions, colour, 2, { maxDist: 8 });
    for (let b = 0; b < PLANES; b++) {
        const vals = new Set();
        for (let v = 0; v < n; v++) vals.add(f[v * PLANES + b]);
        const separating = ((colour[0] >> b) & 1) !== ((colour[1] >> b) & 1);
        // Inert means CONSTANT (whatever the saturated value's sign): a constant field has zero
        // screen gradient, so the shader maps it to an unreachable pixel distance and never draws.
        if (!separating) assert.equal(vals.size, 1, `plane ${b} must be constant, got ${[...vals]}`);
    }
});

test('signed fields cap at maxDist so cost stays local to the boundary', () => {
    const W = 30, { positions, index, n } = grid(W, 3);
    const labels = split(n, W, 1);
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 2);
    const f = signedBoundaryFields(labels, adj, positions, colour, 2, { maxDist: 4 });
    const b = [0, 1, 2, 3].find((i) => ((colour[0] >> i) & 1) !== ((colour[1] >> i) & 1));
    assert.equal(Math.abs(f[20 * PLANES + b]), 4, 'beyond the cap the magnitude saturates');
});

test('medialWall=false leaves the wall boundary unstroked', () => {
    const W = 6, { positions, index, n } = grid(W, 6);
    const labels = split(n, W, 3, -1, 0);     // right half is non-cortex
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 1);
    const on = signedBoundaryFields(labels, adj, positions, colour, 1, { includeWall: true, maxDist: 8 });
    const off = signedBoundaryFields(labels, adj, positions, colour, 1, { includeWall: false, maxDist: 8 });
    const near = (f) => Math.min(...[0, 1, 2, 3].map((b) => Math.abs(f[(2 * W + 2) * PLANES + b])));
    assert.equal(near(on), 0.5, 'the wall edge is an interface when it counts as a region');
    assert.equal(near(off), 8, 'and is not when it does not');
});

test('smoothFields moves the contour without changing which side a vertex is on', () => {
    const W = 9, { positions, index, n } = grid(W, 9);
    // a deliberately ragged boundary — the mesh staircase this is meant to round off
    const labels = new Int16Array(n);
    for (let v = 0; v < n; v++) labels[v] = (v % W) >= (4 + ((Math.floor(v / W) % 2))) ? 1 : 0;
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 2);
    const f = signedBoundaryFields(labels, adj, positions, colour, 2, { maxDist: 8 });
    const b = [0, 1, 2, 3].find((i) => ((colour[0] >> i) & 1) !== ((colour[1] >> i) & 1));
    const before = [...f];
    smoothFields(f, adj, 4, null);
    // the field genuinely changed (so the contour moved) …
    assert.ok(before.some((v, i) => v !== f[i]), 'smoothing must alter the field');
    // … but far from the boundary the sign is untouched, so parcels do not swap sides
    const sgn = (arr, x, y) => Math.sign(arr[(y * W + x) * PLANES + b]);
    assert.equal(sgn(f, 0, 4), sgn(before, 0, 4));
    assert.equal(sgn(f, 8, 4), sgn(before, 8, 4));
});

test('smoothFields with 0 iterations is the identity', () => {
    const W = 5, { positions, index, n } = grid(W, 5);
    const labels = split(n, W, 2);
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, 2);
    const f = signedBoundaryFields(labels, adj, positions, colour, 2, { maxDist: 8 });
    const copy = [...f];
    smoothFields(f, adj, 0, null);
    assert.deepEqual([...f], copy);
});

/** Unpack a vertex's candidate info (see ringCandidates). */
const unpack = (x) => ({
    n: x & 3,
    codes: [(x >> 2) & 15, (x >> 6) & 15, (x >> 10) & 15],
    walls: [(x >> 14) & 1, (x >> 15) & 1, (x >> 16) & 1],
});

/** The shader's choice (CRISP_FRAG_PARS, gbCrispPick) ported line for line: the candidate slot
 *  whose colour code the interpolated fields `s` violate least, or -1 to keep the blend. */
function pick(info, s) {
    const { n, codes } = unpack(info);
    if (!n) return -1;
    let mask = 0;
    if (n > 1) mask |= codes[0] ^ codes[1];
    if (n > 2) mask |= (codes[0] ^ codes[2]) | (codes[1] ^ codes[2]);
    const violation = (c) => {
        let v = -1e6;
        for (let b = 0; b < PLANES; b++) if ((mask >> b) & 1) v = Math.max(v, ((c >> b) & 1) ? -s[b] : s[b]);
        return v;
    };
    const v = codes.slice(0, n).map(violation);
    let best = 0;
    for (let k = 1; k < n; k++) if (v[k] < v[best]) best = k;
    return best;
}

/** Smoothed fields and candidates for a labelled grid, as the renderer builds them. */
function crispSetup(W, H, labels, nParcels) {
    const { positions, index, n } = grid(W, H);
    const adj = buildAdjacency(index, n);
    const colour = colorParcels(labels, adj, nParcels);
    const fields = signedBoundaryFields(labels, adj, positions, colour, nParcels);
    smoothFields(fields, adj, 4);
    return { index, n, adj, colour, fields, cands: ringCandidates(labels, adj, colour, nParcels) };
}

/** The region the shader paints at barycentric weights w in triangle t (the provoking vertex is
 *  the triangle's last corner, as in WebGL). */
function regionAt({ index, fields, cands }, t, w) {
    const tri = [index[3 * t], index[3 * t + 1], index[3 * t + 2]];
    const sum = w[0] + w[1] + w[2];
    const s = [0, 1, 2, 3].map((b) => tri.reduce((a, v, i) => a + (w[i] / sum) * fields[v * PLANES + b], 0));
    const prov = tri[2];
    const k = pick(cands.info[prov], s);
    return { region: k < 0 ? null : cands.cand[3 * prov + k], s, tri };
}

const SAMPLES = [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [1, 2, 6], [6, 2, 1], [2, 6, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]];

test('ringCandidates: each vertex lists its own region first, then the others in its one-ring', () => {
    const W = 8, { index, n } = grid(W, 5);
    const adj = buildAdjacency(index, n);
    const labels = split(n, W, 4, 1, 0);
    const colour = colorParcels(labels, adj, 2);
    const { cand, info, wall } = ringCandidates(labels, adj, colour, 2);
    assert.equal(wall, 2);
    for (let v = 0; v < n; v++) {
        const x = v % W, u = unpack(info[v]);
        const near = x === 3 || x === 4;               // one step from the other side
        assert.equal(u.n, near ? 2 : 1, `vertex ${v}`);
        assert.equal(cand[3 * v], labels[v], 'own region first');
        if (near) assert.equal(cand[3 * v + 1], 1 - labels[v]);
        for (let k = 0; k < u.n; k++) assert.equal(u.codes[k], colour[cand[3 * v + k]]);
        assert.equal(cand[3 * v + 2], -1);
        assert.equal(Math.fround(info[v]), info[v], 'exact in a float32');
    }
});

test('ringCandidates: keeps the blend where the fields cannot decide', () => {
    // Four quadrants meet: a vertex whose ring holds all four has one more than it can carry.
    const W = 8, H = 8, { index, n } = grid(W, H);
    const adj = buildAdjacency(index, n);
    const quad = new Int16Array(n);
    for (let v = 0; v < n; v++) quad[v] = ((v % W) >= 4 ? 1 : 0) + (Math.floor(v / W) >= 4 ? 2 : 0);
    const four = ringCandidates(quad, adj, colorParcels(quad, adj, 4), 4);
    const ringSize = (v) => new Set([quad[v], ...[...adj.neighbours.slice(adj.offsets[v], adj.offsets[v + 1])]
        .map((w) => quad[w])]).size;
    const crowded = [...Array(n).keys()].filter((v) => ringSize(v) === 4);
    assert.ok(crowded.length > 0);
    for (const v of crowded) assert.equal(unpack(four.info[v]).n, 0, `vertex ${v}`);
    assert.equal(unpack(four.info[0]).n, 1, 'far from the corner nothing changes');

    // A one-column strip of 0 between 1 and 2, which never touch: 1 and 2 share a colour, so a
    // strip vertex (whose ring holds both) cannot tell them apart.
    const strip = new Int16Array(n);
    for (let v = 0; v < n; v++) { const x = v % W; strip[v] = x < 4 ? 1 : x === 4 ? 0 : 2; }
    const colour = colorParcels(strip, adj, 3);
    assert.equal(colour[1], colour[2]);
    const st = ringCandidates(strip, adj, colour, 3);
    assert.equal(unpack(st.info[2 * W + 4]).n, 0);
    assert.equal(unpack(st.info[2 * W + 3]).n, 2, 'a vertex beside the strip sees only 1 and 0');

    // A wall left out of the fields: the parcels beside it keep the blend; the wall flag is set
    // when it is in.
    const wl = new Int16Array(n);
    for (let v = 0; v < n; v++) wl[v] = (v % W) < 2 ? -1 : 0;
    const wcol = colorParcels(wl, adj, 1);
    assert.equal(unpack(ringCandidates(wl, adj, wcol, 1, { includeWall: false }).info[2]).n, 0);
    const withWall = ringCandidates(wl, adj, wcol, 1);
    const u = unpack(withWall.info[2]);
    assert.equal(u.n, 2);
    assert.deepEqual([withWall.cand[6], withWall.cand[7]], [0, 1]);
    assert.deepEqual(u.walls, [0, 1, 0]);
});

test('regionConstant: true only when every region, the wall included, holds one value', () => {
    const labels = Int16Array.from([0, 0, 1, 1, -1, -1]);
    assert.equal(regionConstant(Float32Array.from([2, 2, -1, -1, 0, 0]), labels), true);
    assert.equal(regionConstant(Float32Array.from([2, 2, -1, -1, 0, 3]), labels), false, 'wall varies');
    assert.equal(regionConstant(Float32Array.from([2, 2.5, -1, -1, 0, 0]), labels), false);
    assert.equal(regionConstant(Float32Array.from([NaN, NaN, 1, 1, 0, 0]), labels), true, 'NaN equals NaN');
    assert.equal(regionConstant(Float32Array.from([1, 1]), labels), false, 'length mismatch');
});

test('fillCrispCandidates: each slot takes its region colour and value, no data as -1', () => {
    const W = 6, { index, n } = grid(W, 3);
    const adj = buildAdjacency(index, n);
    const labels = split(n, W, 3, 1, 0);
    const cands = ringCandidates(labels, adj, colorParcels(labels, adj, 2), 2);
    const values = Float32Array.from(labels, (l) => (l ? 0.75 : NaN));
    const colours = new Float32Array(3 * n);
    for (let v = 0; v < n; v++) colours.set(labels[v] ? [1, 0, 0] : [0, 0, 1], 3 * v);
    const outs = [0, 1, 2].map(() => new Float32Array(4 * n));
    fillCrispCandidates(cands, labels, colours, values, outs);
    const slot = (k, v) => [...outs[k].slice(4 * v, 4 * v + 4)];
    assert.deepEqual(slot(0, 3), [1, 0, 0, 0.75], 'own region of a right-hand vertex');
    assert.deepEqual(slot(1, 3), [-1, -1, -1, 0], 'its neighbour has no data (NaN)');
    assert.deepEqual(slot(2, 3), [0, 0, 0, 0], 'empty slot');
    assert.deepEqual(slot(0, 0), [-1, -1, -1, 0]);
});

test('crisp choice on a smoothed staircase: the colour changes exactly on the drawn line', () => {
    // Two regions differ in one bit-plane, whose zero contour is the drawn line. At any point of
    // any triangle the shader must paint the region on that point's side of the contour.
    const W = 12, H = 12, labels = new Int16Array(W * H);
    for (let v = 0; v < W * H; v++) labels[v] = (v % W) + Math.floor(v / W) > 11 ? 1 : 0;
    const S = crispSetup(W, H, labels, 2);
    const plane = 31 - Math.clz32(S.colour[0] ^ S.colour[1]);
    const setRegion = (S.colour[1] >> plane) & 1 ? 1 : 0;
    let checked = 0;
    for (let t = 0; t < S.index.length / 3; t++) {
        for (const w of SAMPLES) {
            const { region, s } = regionAt(S, t, w);
            assert.notEqual(region, null, `triangle ${t} kept the blend`);
            if (Math.abs(s[plane]) < 1e-9) continue;
            assert.equal(region, s[plane] > 0 ? setRegion : 1 - setRegion, `triangle ${t}, weights ${w}`);
            checked++;
        }
    }
    assert.ok(checked > 1500);
});

test('crisp choice at a junction of three regions: no blend, and each region where its fields say', () => {
    // Left half region 0; the right half split into 1 (top) and 2 (bottom): a T junction.
    const W = 12, H = 12, labels = new Int16Array(W * H);
    for (let v = 0; v < W * H; v++) {
        const x = v % W, y = Math.floor(v / W);
        labels[v] = x < 6 ? 0 : y < 6 ? 1 : 2;
    }
    const S = crispSetup(W, H, labels, 3);
    const codes = [0, 1, 2].map((r) => S.colour[r]);
    assert.equal(new Set(codes).size, 3);
    let checked = 0, agreed = 0, samples = 0, foreign = 0;
    for (let t = 0; t < S.index.length / 3; t++) {
        for (const w of SAMPLES) {
            const { region, s, tri } = regionAt(S, t, w);
            assert.notEqual(region, null, `triangle ${t} kept the blend`);
            samples++;
            if (!tri.some((v) => labels[v] === region)) foreign++;   // only in a sliver between two lines
            // Where exactly one of the triangle's corner regions matches every field sign, that
            // region is painted. (Between two contours of one boundary, whose regions differ in
            // two planes, the signs can spell a third region that is not in the triangle; the
            // shader keeps to the triangle's own regions there.)
            const corners = [...new Set(tri.map((v) => labels[v]))];
            const matches = corners.filter((r) =>
                [0, 1, 2, 3].every((b) => ((codes[r] >> b) & 1) ? s[b] > 0 : s[b] < 0));
            if (matches.length === 1) { checked++; if (matches[0] === region) agreed++; }
        }
    }
    assert.ok(checked > 1000);
    assert.equal(agreed, checked);
    assert.ok(foreign < 0.01 * samples, `${foreign} of ${samples} samples painted a region the triangle lacks`);
});
