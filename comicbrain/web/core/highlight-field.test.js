import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdjacency } from './parcel-field.js';
import { highlightMembers, highlightField, highlightStyle } from './highlight-field.js';

/** A flat W×H vertex grid with unit spacing, two triangles per cell (as in parcel-field.test.js). */
function grid(W, H) {
    const positions = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = y * W + x;
        positions[3 * v] = x; positions[3 * v + 1] = y;
    }
    const index = [];
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        const a = y * W + x, b = a + 1, c = a + W, d = c + 1;
        index.push(a, b, c, b, d, c);
    }
    return { positions, adj: buildAdjacency(new Uint32Array(index), W * H), n: W * H };
}
const columns = (W, H, f) => Float32Array.from({ length: W * H }, (_, v) => f(v % W, Math.floor(v / W)));

test('members pass the threshold by magnitude, or by sign with positiveOnly', () => {
    const values = new Float32Array([0.5, -0.5, 0.1, NaN, 0.9]);
    assert.deepEqual([...highlightMembers(values, { threshold: 0.4 })], [1, 1, 0, 0, 1]);
    assert.deepEqual([...highlightMembers(values, { threshold: 0.4, positiveOnly: true })], [1, 0, 0, 0, 1]);
    const noData = new Float32Array([0, 0, 0, 0, 1]), mask = new Float32Array([0, 1, 1, 1, 1]);
    assert.deepEqual([...highlightMembers(values, { threshold: 0.4, noData, mask })], [0, 1, 0, 0, 0]);
});

test('no boundary, no field', () => {
    const { positions, adj, n } = grid(5, 5);
    assert.equal(highlightField(new Float32Array(n).fill(1), adj, positions, { threshold: 0.5 }), null);
    assert.equal(highlightField(new Float32Array(n).fill(0), adj, positions, { threshold: 0.5 }), null);
});

test('a stepped map puts the boundary on edge midpoints and measures distance in mm', () => {
    const W = 9, H = 5, { positions, adj } = grid(W, H);
    const values = columns(W, H, (x) => (x >= 4 ? 1 : 0));          // columns 4..8 highlighted
    const f = highlightField(values, adj, positions, { threshold: 0.5, stepped: true, smoothing: 0 });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        // The boundary is at x = 3.5; distances run along the grid's rows.
        assert.ok(Math.abs(f[y * W + x] - (x - 3.5)) < 1e-6, `(${x},${y}) = ${f[y * W + x]}`);
    }
});

test('adjacent regions above threshold share one outline: no boundary between them', () => {
    const W = 12, H = 4, { positions, adj } = grid(W, H);
    // Three "parcels" in columns 0..3, 4..7, 8..11 with values 0, 0.6, 0.9.
    const values = columns(W, H, (x) => (x < 4 ? 0 : x < 8 ? 0.6 : 0.9));
    const f = highlightField(values, adj, positions, { threshold: 0.5, stepped: true, smoothing: 0 });
    for (let y = 0; y < H; y++) {
        assert.ok(f[y * W + 3] < 0 && f[y * W + 4] > 0, 'the outer boundary');
        // Across the 0.6 / 0.9 border the field keeps rising: it has no zero there.
        assert.ok(f[y * W + 7] > 0 && f[y * W + 8] > f[y * W + 7]);
    }
    // A stricter threshold moves the outline to the next border.
    const g = highlightField(values, adj, positions, { threshold: 0.8, stepped: true, smoothing: 0 });
    for (let y = 0; y < H; y++) assert.ok(g[y * W + 7] < 0 && g[y * W + 8] > 0);
});

test('a continuous map puts the boundary where the interpolated value meets the threshold', () => {
    const W = 9, H = 3, { positions, adj } = grid(W, H);
    const values = columns(W, H, (x) => x / 8);                     // rises 0..1 across the grid
    const f = highlightField(values, adj, positions, { threshold: 0.4, smoothing: 0 });
    // value(x) = 0.4 at x = 3.2: vertex 3 is 0.2 outside, vertex 4 is 0.8 inside.
    assert.ok(Math.abs(f[W + 3] + 0.2) < 1e-5 && Math.abs(f[W + 4] - 0.8) < 1e-5, `${f[W + 3]}, ${f[W + 4]}`);
});

test('distances stop at maxDist, and smoothing keeps the sign of both sides', () => {
    const W = 30, H = 6, { positions, adj } = grid(W, H);
    const values = columns(W, H, (x) => (x >= 15 ? 1 : 0));
    const f = highlightField(values, adj, positions, { threshold: 0.5, stepped: true, maxDist: 5 });
    assert.ok(Math.abs(f[0] + 5) < 1e-6 && Math.abs(f[W - 1] - 5) < 1e-6);
    for (let v = 0; v < f.length; v++) assert.equal(f[v] > 0, v % W >= 15);
});

test('highlightStyle merges an overlay over the global block and fills the defaults', () => {
    const style = { highlight: { enabled: true, color: '#ff0000', glow: { radius: 6 } },
        overlays: [{}, { highlight: { width: 9, glow: { color: '#00ff00' } } }] };
    const a = highlightStyle(style, 0), b = highlightStyle(style, 1);
    assert.deepEqual(a, { enabled: true, threshold: null, color: '#ff0000', width: 5, opacity: 1,
        glow: { radius: 6, color: '#ff0000', opacity: 0.6 } });
    assert.equal(b.width, 9);
    assert.deepEqual(b.glow, { radius: 6, color: '#00ff00', opacity: 0.6 });
    assert.equal(highlightStyle({}, 0).enabled, false);
});
