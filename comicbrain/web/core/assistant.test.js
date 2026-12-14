import test from 'node:test';
import assert from 'node:assert/strict';
import {
    assistantPrompt, extractRecipe, recipeToConfig, relaxJSON, diffPaths, describeChanges,
    syncInPlace, annotateViews, compactJSON,
} from './assistant.js';
import { resolveConfig } from './presets.js?v=sheet-v1';
import { buildSpec } from '../controls/cli-export.js?v=fslr-v2';

const fourPanel = () => resolveConfig('fourPanel');
const freeCanvas = () => resolveConfig('freeDefault');
const reply = (obj, before = 'Here you go:', after = 'I made the lines thinner.') =>
    `${before}\n\n\`\`\`json\n${JSON.stringify(obj, null, 2)}\n\`\`\`\n\n${after}`;

test('the prompt carries the recipe, the request, the allowed names and the reply format', () => {
    const cfg = fourPanel();
    const spec = buildSpec(cfg, [{ src: { file: { name: 'faces.nii.gz' } }, meta: { name: 'faces' } }]);
    const text = assistantPrompt(spec, {
        request: 'thinner lines', colormaps: ['viridis', 'viridis_r', 'magma', 'magma_r'],
        atlases: ['schaefer400_7'], surfaces: ['pial', 'inflated'],
    });
    assert.match(text, /What I want: thinner lines\n$/);
    assert.match(text, /colormap: viridis, magma\. Add _r/);
    assert.match(text, /view: left_lateral, right_lateral/);
    assert.match(text, /"schaefer400_7"/);
    assert.match(text, /"inputs" lists the 1 loaded map /);
    assert.ok(!text.includes('—'), 'no em-dashes in the prompt');
    // The embedded recipe parses back to the exported recipe, with each panel's view named.
    const embedded = extractRecipe(text);
    assert.deepEqual(embedded.style, spec.style);
    assert.deepEqual(embedded.layout.panels.map((p) => p.view), ['left_lateral', 'right_lateral', 'left_medial', 'right_medial']);
    // An empty request leaves the line open for the user to type after it.
    assert.match(assistantPrompt(spec), /What I want: $/);
});

test('compactJSON keeps arrays of plain values on one line and still parses', () => {
    const v = { a: [1, 2, 3], b: { c: ['x, y', 'z'] }, d: [{ e: [true, null] }] };
    const s = compactJSON(v);
    assert.deepEqual(JSON.parse(s), v);
    assert.match(s, /"a": \[1, 2, 3\]/);
    assert.match(s, /"c": \["x, y", "z"\]/);
});

test('extractRecipe takes the last parseable block, and reads bare or relaxed JSON', () => {
    const text = 'Old:\n```json\n{"style": {"gamma": 1}}\n```\nNew:\n```json\n{"style": {"gamma": 0.8}}\n```';
    assert.deepEqual(extractRecipe(text), { style: { gamma: 0.8 } });
    assert.deepEqual(extractRecipe('Sure. {"render": {"background": "#000000"}} Done.'), { render: { background: '#000000' } });
    const relaxed = '```\n{\n  // thinner\n  "style": {"outline": {"width": 2,},},\n}\n```';
    assert.deepEqual(extractRecipe(relaxed), { style: { outline: { width: 2 } } });
    // A bare style fragment is read as a style edit.
    assert.deepEqual(extractRecipe('```json\n{"outline": {"width": 3}}\n```'), { style: { outline: { width: 3 } } });
    assert.throws(() => extractRecipe(''), /Paste the assistant/);
    assert.throws(() => extractRecipe('I could not do that.'), /No recipe found/);
    assert.throws(() => extractRecipe('```json\n{"brightness": 2}\n```'), /no "style", "layout" or "render"/);
});

test('relaxJSON leaves strings alone', () => {
    const s = '{"a": "http://x//y, }", /* c */ "b": [1, 2,], "c": "say \\"hi\\" // not a comment"}';
    assert.deepEqual(JSON.parse(relaxJSON(s)), { a: 'http://x//y, }', b: [1, 2], c: 'say "hi" // not a comment' });
});

test('a partial style edit merges deeply and leaves everything else as it was', () => {
    const cfg = fourPanel();
    const { config, changes, warnings } = recipeToConfig(extractRecipe(reply({ style: { outline: { width: 2.5 } } })), cfg);
    assert.equal(config.style.outline.width, 2.5);
    assert.equal(config.style.outline.color, cfg.style.outline.color);
    assert.deepEqual(config.layout.panels.map((p) => p.id), cfg.layout.panels.map((p) => p.id));
    assert.deepEqual(changes, [{ path: 'style.outline.width', from: cfg.style.outline.width, to: 2.5 }]);
    assert.deepEqual(warnings, []);
    assert.equal(cfg.style.outline.width, 7, 'the live config is not touched');
});

test('per-map styles merge by position; {} keeps a map as it is', () => {
    const cfg = fourPanel();
    cfg.style.overlays = [{ colormap: 'viridis', threshold: 3 }, { colormap: 'Reds' }];
    const { config } = recipeToConfig({ style: { overlays: [{}, { colormap: 'magma', gamma: 1 }] } }, cfg, { nOverlays: 2 });
    assert.deepEqual(config.style.overlays, [{ colormap: 'viridis', threshold: 3 }, { colormap: 'magma', gamma: 1 }]);
});

test('a complete recipe sent back unchanged changes nothing', () => {
    const cfg = freeCanvas();
    const spec = buildSpec(cfg, []);
    const { config, changes } = recipeToConfig(extractRecipe(assistantPrompt(spec)), cfg);
    assert.deepEqual(changes, []);
    assert.deepEqual(config.style, cfg.style);
});

test('settings Comicbrain does not have are dropped with a warning', () => {
    const cfg = fourPanel();
    const { config, warnings } = recipeToConfig({
        style: { glow: true, outline: { width: 3, sparkle: 1 }, overlays: [{ hidden: true, shimmer: 2 }] },
        render: { dpi: 300, width: 9000, background: '#fafafa' },
    }, cfg, { nOverlays: 1 });
    assert.equal(config.style.glow, undefined);
    assert.equal(config.style.outline.sparkle, undefined);
    assert.equal(config.style.outline.width, 3);
    assert.deepEqual(config.style.overlays[0], { hidden: true });
    assert.equal(config.render.background, '#fafafa');
    assert.equal(config.render.width, cfg.render.width, 'the browser canvas size is not taken from a reply');
    assert.equal(warnings.length, 1);
    for (const k of ['style.glow', 'style.outline.sparkle', 'style.overlays[0].shimmer', 'render.dpi'])
        assert.ok(warnings[0].includes(k), k);
});

test('a new panel list by view: ids, titles, mode and grid are filled in', () => {
    const cfg = freeCanvas();
    const { config, changes } = recipeToConfig({ layout: { panels: [
        { view: 'left_lateral', cell: { row: 0, col: 0 } },
        { view: 'right_lateral', cell: { row: 0, col: 1 } },
        { view: 'dorsal', cell: { row: 0, col: 2 } },
    ] } }, cfg);
    const L = config.layout;
    assert.equal(L.mode, 'grid');
    assert.deepEqual(L.panels.map((p) => p.id), ['p1', 'p2', 'p3']);
    assert.deepEqual(L.panels.map((p) => p.title), ['L Lateral', 'R Lateral', 'Dorsal']);
    assert.deepEqual([L.grid.rows, L.grid.cols, L.grid.colWeights], [1, 3, [1, 1, 1]]);
    assert.deepEqual(L.panels.map((p) => p.camera.plane), ['left_lateral', 'right_lateral', 'dorsal']);
    assert.equal(L.panels[2].content.hemisphere, 'both');
    assert.ok(describeChanges(changes).includes('layout.panels: 4 → 3 panels'));
});

test('a panel keeps what the reply leaves out, and switches cleanly between cell and place', () => {
    const cfg = fourPanel();
    // Only the view of one panel changes; framing and the cell come from the current panel.
    const { config } = recipeToConfig({ layout: { panels: [
        { id: 'L_lat', view: 'anterior' }, { id: 'R_lat' }, { id: 'L_med' }, { id: 'R_med' },
    ] } }, cfg);
    const p = config.layout.panels[0];
    assert.equal(p.camera.plane, 'anterior');
    assert.equal(p.content.hemisphere, 'both');
    assert.equal(p.title, 'Anterior');
    assert.equal(p.framing.fit, 'shared');
    assert.deepEqual(p.cell, { row: 0, col: 0 });
    // Moving the same panels onto a free canvas drops their grid cells.
    const free = recipeToConfig({ layout: { panels: cfg.layout.panels.map((q, i) => (
        { id: q.id, place: { x: i * 0.25, y: 0, w: 0.25, h: 1 } })) } }, cfg).config.layout;
    assert.equal(free.mode, 'free');
    assert.ok(free.panels.every((q) => q.place && !q.cell));
});

test('a camera plane edited without its view still takes effect', () => {
    const cfg = fourPanel();
    const panels = annotateViews(structuredClone(cfg.layout)).panels;
    panels[1].camera = { plane: 'dorsal' };     // view left at 'right_lateral'
    const { config } = recipeToConfig({ layout: { panels } }, cfg);
    assert.equal(config.layout.panels[1].camera.plane, 'dorsal');
    assert.equal(config.layout.panels[1].view, 'dorsal');
});

test('an edit that would not render is rejected with the reason', () => {
    const cfg = fourPanel();
    assert.throws(() => recipeToConfig({ style: { voxel: { representation: 'glitter' } } }, cfg),
        /would not render:\nstyle\.voxel\.representation must be one of/);
    assert.throws(() => recipeToConfig({ style: { outline: { color: 'reddish' } } }, cfg), /outline\.color/);
    assert.throws(() => recipeToConfig({ brightness: 2 }, cfg), /not a Comicbrain recipe/);
});

test('colour bar, template and input-count requests are reported, not applied blindly', () => {
    const cfg = fourPanel();
    const r = recipeToConfig({ render: { colorbar: true }, template: { kind: 'none' }, inputs: [{}, {}] }, cfg, { nOverlays: 1 });
    assert.equal(r.colorbar, true);
    assert.equal(r.config.template.kind, 'mni');
    assert.equal(r.warnings.length, 2);
    assert.equal(recipeToConfig({ style: {} }, cfg).colorbar, null);
});

test('diffPaths and describeChanges', () => {
    const d = diffPaths({ a: { b: 1, c: [1, 2] }, p: [{ x: 1 }, { x: 2 }] }, { a: { b: 2, c: [1, 3] }, p: [{ x: 1 }, { x: 5 }] });
    assert.deepEqual(d.map((x) => x.path), ['a.b', 'a.c', 'p[1].x']);
    const lines = describeChanges(Array.from({ length: 12 }, (_, i) => ({ path: `k${i}`, from: i, to: i + 1 })), 10);
    assert.equal(lines.length, 11);
    assert.equal(lines[0], 'k0: 0 → 1');
    assert.equal(lines[10], '...and 2 more');
});

test('syncInPlace keeps nested object identity that controls hold on to', () => {
    const target = { outline: { width: 7, silhouette: { color: null } }, gone: 1, list: [1] };
    const sil = target.outline.silhouette;
    syncInPlace(target, { outline: { width: 2, silhouette: { color: '#ff0000' } }, list: [2, 3], added: { a: 1 } });
    assert.equal(target.outline.silhouette, sil, 'same object');
    assert.deepEqual(target, { outline: { width: 2, silhouette: { color: '#ff0000' } }, list: [2, 3], added: { a: 1 } });
});
