/**
 * sulci.js — the sulcal-depth field that places cortex lines on a very inflated surface. Pure: no
 * THREE, no DOM.
 *
 * On a folded surface a cortex line is a depth jump: a gyrus hides the sulcus behind it. A very
 * inflated surface has opened every sulcus, so there are no jumps left to find, and its lines follow
 * the sulci instead, one along each fundus (the deepest line of a sulcus). Sulcal depth s is how far
 * each vertex moved outward when the surface was inflated: positive in a sulcus, negative on a gyral
 * crown. A fundus is a ridge of s, the line along which s is greatest across the sulcus. The stroke
 * passes find that ridge on screen (passes.js, "Sulci on a very inflated surface") from s and its
 * gradient, which this module computes for each vertex.
 */
import { buildAdjacency } from './parcel-field.js?v=crisp-v1';

/** Width of the smoothing applied to s, in mm (the standard deviation of a Gaussian). It removes
 *  the small bumps of the folded surface and keeps the sulci, which are 5 to 15 mm wide on a very
 *  inflated surface. */
export const SULC_SMOOTH_MM = 2.0;

/**
 * Sulcal depth and its gradient on the displayed surface.
 *
 *   shown, normals  Float32Array (3n)  the displayed (inflated) positions and its unit normals
 *   folded          Float32Array (3n)  the folded positions of the same vertices (pial or midthickness)
 *   index           Uint32Array (3m)   the shared triangles
 *
 * Returns { sulc: Float32Array(n), grad: Float32Array(3n) }: s in mm, smoothed, and its gradient
 * along the displayed surface (mm of depth per mm), which lies in each vertex's tangent plane.
 */
export function sulcalField(shown, normals, folded, index, { smoothMm = SULC_SMOOTH_MM } = {}) {
    const n = shown.length / 3;
    // s = (shown - folded) . normal: the outward distance a vertex moved when the surface was inflated.
    let s = new Float32Array(n);
    for (let i = 0, k = 0; i < n; i++, k += 3)
        s[i] = (shown[k] - folded[k]) * normals[k] + (shown[k + 1] - folded[k + 1]) * normals[k + 1]
             + (shown[k + 2] - folded[k + 2]) * normals[k + 2];

    // Smoothing. One pass replaces s by the mean of itself and the mean of its neighbours, a step of
    // diffusion that spreads each value over a variance of h^2/4, h being the mean edge length; so
    // N passes give a Gaussian of standard deviation h sqrt(N) / 2, and N = 4 (smoothMm / h)^2.
    let edgeSum = 0;
    for (let t = 0; t < index.length; t += 3) {
        const a = 3 * index[t], b = 3 * index[t + 1];
        edgeSum += Math.hypot(shown[a] - shown[b], shown[a + 1] - shown[b + 1], shown[a + 2] - shown[b + 2]);
    }
    const h = edgeSum / Math.max(1, index.length / 3);
    const passes = Math.max(0, Math.round(4 * (smoothMm / Math.max(h, 1e-6)) ** 2));
    if (passes) {
        const { offsets, neighbours } = buildAdjacency(index, n);
        let next = new Float32Array(n);
        for (let p = 0; p < passes; p++) {
            for (let i = 0; i < n; i++) {
                const lo = offsets[i], hi = offsets[i + 1];
                if (hi === lo) { next[i] = s[i]; continue; }
                let sum = 0;
                for (let j = lo; j < hi; j++) sum += s[neighbours[j]];
                next[i] = 0.5 * s[i] + 0.5 * sum / (hi - lo);
            }
            [s, next] = [next, s];
        }
    }

    // Gradient. On a triangle (a, b, c) with unit normal u and area A, the linear interpolant of s
    // has the constant gradient (s_a u x (c - b) + s_b u x (a - c) + s_c u x (b - a)) / 2A. Each
    // vertex takes the area-weighted mean over its triangles, less its component along the normal.
    const grad = new Float32Array(3 * n), weight = new Float32Array(n);
    for (let t = 0; t < index.length; t += 3) {
        const ia = index[t], ib = index[t + 1], ic = index[t + 2];
        const a = 3 * ia, b = 3 * ib, c = 3 * ic;
        const abx = shown[b] - shown[a], aby = shown[b + 1] - shown[a + 1], abz = shown[b + 2] - shown[a + 2];
        const acx = shown[c] - shown[a], acy = shown[c + 1] - shown[a + 1], acz = shown[c + 2] - shown[a + 2];
        let ux = aby * acz - abz * acy, uy = abz * acx - abx * acz, uz = abx * acy - aby * acx;
        const twoA = Math.hypot(ux, uy, uz);
        if (twoA < 1e-12) continue;
        ux /= twoA; uy /= twoA; uz /= twoA;
        // Sum of s_v (u x e_v) over the three vertices, e_v being the edge opposite v.
        let gx = 0, gy = 0, gz = 0;
        const add = (sv, p, q) => {
            const ex = shown[p] - shown[q], ey = shown[p + 1] - shown[q + 1], ez = shown[p + 2] - shown[q + 2];
            gx += sv * (uy * ez - uz * ey); gy += sv * (uz * ex - ux * ez); gz += sv * (ux * ey - uy * ex);
        };
        add(s[ia], c, b); add(s[ib], a, c); add(s[ic], b, a);
        // The triangle's gradient is that sum / 2A; weighted by its area A, it adds sum / 2.
        gx *= 0.5; gy *= 0.5; gz *= 0.5;
        const area = 0.5 * twoA;
        grad[a] += gx; grad[a + 1] += gy; grad[a + 2] += gz; weight[ia] += area;
        grad[b] += gx; grad[b + 1] += gy; grad[b + 2] += gz; weight[ib] += area;
        grad[c] += gx; grad[c + 1] += gy; grad[c + 2] += gz; weight[ic] += area;
    }
    for (let i = 0, k = 0; i < n; i++, k += 3) {
        if (weight[i] > 0) { grad[k] /= weight[i]; grad[k + 1] /= weight[i]; grad[k + 2] /= weight[i]; }
        const d = grad[k] * normals[k] + grad[k + 1] * normals[k + 1] + grad[k + 2] * normals[k + 2];
        grad[k] -= d * normals[k]; grad[k + 1] -= d * normals[k + 1]; grad[k + 2] -= d * normals[k + 2];
    }
    return { sulc: s, grad };
}
