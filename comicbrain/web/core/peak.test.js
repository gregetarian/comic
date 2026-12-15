/**
 * 'peak' colouring (style.voxel.colorBy): the style contract and the shader's march parameters.
 * The march itself runs on the GPU; tests/test_peak_color.py checks it in real renders.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULTS, normalizeConfig, validateConfig, overlayStyle } from './config-schema.js';
import { peakMarchParams, voxelSizes, PEAK_LOOP_CAP } from './peak.js';

const panels = [{ id: 'a', camera: { plane: 'dorsal' }, cell: { row: 0, col: 0 } }];

test('blobs are coloured by their peak along the line of sight by default', () => {
    assert.equal(DEFAULTS.style.voxel.colorBy, 'peak');
    const cfg = normalizeConfig({ layout: { panels } });
    assert.equal(overlayStyle(cfg, 0).colorBy, 'peak');
});

test('colorBy is set globally or per overlay, and only peak or surface is valid', () => {
    const cfg = { style: { voxel: { colorBy: 'surface' }, overlays: [{ voxel: { colorBy: 'peak' } }] } };
    assert.equal(overlayStyle(cfg, 0).colorBy, 'peak');
    assert.equal(overlayStyle(cfg, 1).colorBy, 'surface');
    for (const colorBy of ['peak', 'surface']) {
        assert.deepEqual(validateConfig({ style: { voxel: { colorBy } }, layout: { panels } }).errors, []);
    }
    const bad = validateConfig({ style: { voxel: { colorBy: 'mean' }, overlays: [{ voxel: { colorBy: 'max' } }] }, layout: { panels } }).errors;
    assert.ok(bad.some((e) => e.startsWith('style.voxel.colorBy')));
    assert.ok(bad.some((e) => e.startsWith('style.overlays[0].voxel.colorBy')));
});

test('the march steps half a voxel, allows 1.5 voxels of grace and can cross the whole volume', () => {
    const affine = [[-2, 0, 0, 90], [0, 2, 0, -126], [0, 0, 2, -72], [0, 0, 0, 1]];
    assert.deepEqual(voxelSizes(affine), [2, 2, 2]);
    const dims = [60, 80, 50];
    const p = peakMarchParams(affine, dims);
    const diag = Math.hypot(120, 160, 100);
    assert.equal(p.step, 1);
    assert.equal(p.grace, 3);
    assert.ok(p.maxSteps * p.step >= diag);
    assert.ok(p.maxSteps < PEAK_LOOP_CAP);
});

test('fine or anisotropic grids keep the march inside the shader loop', () => {
    const fine = peakMarchParams([[0.5, 0, 0, 0], [0, 0.5, 0, 0], [0, 0, 0.5, 0], [0, 0, 0, 1]], [400, 480, 400]);
    assert.ok(fine.maxSteps < PEAK_LOOP_CAP);
    assert.ok(fine.maxSteps * fine.step >= Math.hypot(200, 240, 200));
    const aniso = peakMarchParams([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 4, 0], [0, 0, 0, 1]], [100, 100, 30]);
    assert.equal(aniso.step, 0.5);       // half the SMALLEST edge, so no voxel is skipped
    assert.equal(aniso.grace, 6);        // 1.5 x the LARGEST edge
});
