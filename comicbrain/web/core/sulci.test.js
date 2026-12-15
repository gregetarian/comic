import test from 'node:test';
import assert from 'node:assert/strict';
import { sulcalField, SULC_SMOOTH_MM } from './sulci.js';

/** A flat grid (the "inflated" surface, normal +z) over x in [-15, 15], y in [-5, 5] mm, step
 *  `step`, and a folded copy sunk by a Gaussian valley along y: depth(x) = A exp(-x^2 / 2w^2). */
function valley(step = 0.5, A = 5, w = 3) {
    const xs = [], ys = [];
    for (let x = -15; x <= 15 + 1e-9; x += step) xs.push(x);
    for (let y = -5; y <= 5 + 1e-9; y += step) ys.push(y);
    const W = xs.length, H = ys.length, n = W * H;
    const shown = new Float32Array(3 * n), folded = new Float32Array(3 * n), normals = new Float32Array(3 * n);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const v = j * W + i, x = xs[i], y = ys[j];
        shown.set([x, y, 0], 3 * v);
        folded.set([x, y, -A * Math.exp(-x * x / (2 * w * w))], 3 * v);
        normals.set([0, 0, 1], 3 * v);
    }
    const index = [];
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
        const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
        index.push(a, b, c, b, d, c);
    }
    return { shown, folded, normals, index: new Uint32Array(index), W, H, xs };
}

test('sulcal depth is how far each vertex moved outward, unsmoothed', () => {
    const m = valley();
    const { sulc } = sulcalField(m.shown, m.normals, m.folded, m.index, { smoothMm: 0 });
    const row = 10 * m.W;                                      // y = 0
    for (let i = 0; i < m.W; i++)
        assert.ok(Math.abs(sulc[row + i] - 5 * Math.exp(-(m.xs[i] ** 2) / 18)) < 1e-5);
});

test('the gradient points up the valley walls to the fundus and lies in the surface', () => {
    const m = valley();
    const { sulc, grad } = sulcalField(m.shown, m.normals, m.folded, m.index, { smoothMm: 1 });
    const row = 10 * m.W, at = (x) => row + Math.round((x + 15) / 0.5);
    // Deepest along the fundus (x = 0), and symmetric about it.
    let best = 0;
    for (let i = 0; i < m.W; i++) if (sulc[row + i] > sulc[row + best]) best = i;
    assert.equal(m.xs[best], 0);
    assert.ok(Math.abs(sulc[at(-4)] - sulc[at(4)]) < 1e-4);
    // Uphill towards the fundus from both walls, flat across it, nothing along y or z.
    assert.ok(grad[3 * at(-3)] > 0.5 && grad[3 * at(3)] < -0.5);
    assert.ok(Math.abs(grad[3 * at(0)]) < 1e-4);
    for (const x of [-6, -3, 0, 3, 6]) {
        assert.ok(Math.abs(grad[3 * at(x) + 1]) < 1e-4);
        assert.equal(grad[3 * at(x) + 2], 0);
    }
    // The slope matches the smoothed valley's: s'(x) = -x s(x) / (w^2 + sigma^2), within 15%.
    const expect = 3 * sulc[at(-3)] / (9 + 1);
    assert.ok(Math.abs(grad[3 * at(-3)] - expect) < 0.15 * expect, `${grad[3 * at(-3)]} vs ${expect}`);
});

test('smoothing widens the valley and lowers its floor, as a Gaussian of smoothMm would', () => {
    const m = valley();
    const raw = sulcalField(m.shown, m.normals, m.folded, m.index, { smoothMm: 0 }).sulc;
    const c = 10 * m.W + 30;                                   // x = 0, y = 0
    // A Gaussian of width 3 mm blurred by one of width sigma keeps its integral, so its peak falls
    // by 3 / sqrt(9 + sigma^2). The default smoothing is SULC_SMOOTH_MM.
    for (const [opts, sigma] of [[{ smoothMm: 1 }, 1], [{}, SULC_SMOOTH_MM]]) {
        const sm = sulcalField(m.shown, m.normals, m.folded, m.index, opts).sulc;
        assert.ok(sm[c] < raw[c]);
        const expect = 5 * 3 / Math.sqrt(9 + sigma * sigma);
        assert.ok(Math.abs(sm[c] - expect) < 0.25, `sigma ${sigma}: ${sm[c]} vs ${expect}`);
    }
});
