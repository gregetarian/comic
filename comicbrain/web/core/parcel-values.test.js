import test from 'node:test';
import assert from 'node:assert/strict';
import { parseValueTable, inferAtlas, valuesToVertexMaps, namedValuesToParcelOrder, splitSubcortex }
    from './parcel-values.js';

// The shapes a per-parcel result actually arrives in. Every one of these is the same three values.
test('parseValueTable accepts a bare vector, one value per line', () => {
    assert.deepEqual(parseValueTable('1.5\n-2\n3\n'), { names: null, values: [1.5, -2, 3] });
});

test('parseValueTable drops a header line from a bare vector', () => {
    assert.deepEqual(parseValueTable('value\n1.5\n-2\n3\n'), { names: null, values: [1.5, -2, 3] });
});

test('parseValueTable reads a single comma-separated row as a vector', () => {
    assert.deepEqual(parseValueTable('1.5,-2,3'), { names: null, values: [1.5, -2, 3] });
    assert.deepEqual(parseValueTable('beta,1.5,-2,3'), { names: null, values: [1.5, -2, 3] });
});

test('parseValueTable reads region,value pairs with or without a header', () => {
    const want = { names: ['a', 'b'], values: [1.5, -2] };
    assert.deepEqual(parseValueTable('region,value\na,1.5\nb,-2\n'), want);
    assert.deepEqual(parseValueTable('a,1.5\nb,-2\n'), want);
    assert.deepEqual(parseValueTable('region\tvalue\na\t1.5\nb\t-2\n'), want);
    assert.deepEqual(parseValueTable('a 1.5\nb -2\n'), want);
});

test('parseValueTable tolerates blank lines and a trailing delimiter', () => {
    assert.deepEqual(parseValueTable('\n1.5,\n\n-2,\n'), { names: null, values: [1.5, -2] });
});

test('parseValueTable fails loudly on a non-numeric value, naming the row', () => {
    // Silently coercing to NaN would paint a parcel with a hole and never say why.
    assert.throws(() => parseValueTable('a,1.5\nb,n/a\n'), /row 2 \("b"\).*n\/a/);
    assert.throws(() => parseValueTable('1.5\nn\/a\n'), /row 2/);
    assert.throws(() => parseValueTable('   \n'), /empty/);
});

const ATLASES = {
    schaefer400_7: { nparcels: 400 }, schaefer400_17: { nparcels: 400 },
    schaefer100_7: { nparcels: 100 }, dk68: { nparcels: 68 },
};

test('inferAtlas resolves a unique parcel count on its own', () => {
    const got = inferAtlas({ names: null, values: new Array(100).fill(0) }, ATLASES);
    assert.deepEqual(got.candidates, ['schaefer100_7']);
});

test('inferAtlas refuses to guess between atlases of the same size', () => {
    // A bare 400-long vector is equally Schaefer-400 7- or 17-network. Picking one silently would
    // mislabel every parcel in the figure, so the caller has to ask.
    const got = inferAtlas({ names: null, values: new Array(400).fill(0) }, ATLASES);
    assert.deepEqual(got.candidates.sort(), ['schaefer400_17', 'schaefer400_7']);
    assert.match(got.reason, /match 2 atlases/);
});

test('inferAtlas reports when nothing has that parcel count', () => {
    const got = inferAtlas({ names: null, values: new Array(7).fill(0) }, ATLASES);
    assert.deepEqual(got.candidates, []);
    assert.match(got.reason, /no baked atlas has 7 parcels/);
});

test('inferAtlas uses region names to break a length tie', () => {
    const names = ['7Networks_LH_Vis_1', '7Networks_LH_Vis_2'];
    const atlases = { a7: { nparcels: 2 }, a17: { nparcels: 2 } };
    const lists = { a7: names, a17: ['17Networks_LH_VisCent_1', '17Networks_LH_VisCent_2'] };
    const got = inferAtlas({ names, values: [1, 2] }, atlases, lists);
    assert.deepEqual(got.candidates, ['a7']);
    assert.match(got.reason, /region names/);
});

const ATLAS = {
    // 4 vertices per hemi; -1 is the medial wall. Parcels: lh a,b then rh a,b.
    lh: new Int16Array([0, 0, 1, -1]),
    rh: new Int16Array([2, 3, -1, -1]),
    names: ['a', 'b', 'a', 'b'],
    hemis: ['lh', 'lh', 'rh', 'rh'],
};

test('valuesToVertexMaps paints parcels and leaves the medial wall at 0', () => {
    const m = valuesToVertexMaps([10, 20, 30, 40], ATLAS);
    assert.deepEqual([...m.lh], [10, 10, 20, 0]);
    assert.deepEqual([...m.rh], [30, 40, 0, 0]);
});

test('valuesToVertexMaps fails loudly on a length mismatch', () => {
    assert.throws(() => valuesToVertexMaps([1, 2, 3], ATLAS), /got 3 values but this atlas has 4/);
});

test('a bare region name is bilateral; an lh_/rh_ prefix is not', () => {
    // FreeSurfer atlases spell a region identically in both hemispheres.
    assert.deepEqual([...namedValuesToParcelOrder(['a'], [9], ATLAS)], [9, 0, 9, 0]);
    assert.deepEqual([...namedValuesToParcelOrder(['lh_a'], [9], ATLAS)], [9, 0, 0, 0]);
    assert.deepEqual([...namedValuesToParcelOrder(['a_rh'], [9], ATLAS)], [0, 0, 9, 0]);
});

test('an unmatched region name raises rather than silently dropping the row', () => {
    assert.throws(() => namedValuesToParcelOrder(['nope'], [1], ATLAS), /not in this atlas.*"nope"/);
    assert.throws(() => namedValuesToParcelOrder(['Left-Lateral-Ventricle'], [1], ATLAS),
        /Accepted aseg structures: Left-Thalamus, .*Left-VentralDC, .*Brain-Stem/);
});


test('DK68 is uniquely inferred from a 68-value vector', () => {
    const got = inferAtlas({ names: null, values: new Array(68).fill(0) }, ATLASES);
    assert.deepEqual(got.candidates, ['dk68']);
});

// Cortex + subcortex tables (mirrors tests/test_subcortex_values.py for the Python reader).
test('splitSubcortex separates the 14 aseg structures, accepting FreeSurfer LUT names', () => {
    const sub = ['L-Thalamus', 'Left-Caudate', 'Left-Putamen', 'Left-Pallidum', 'Left-Hippocampus', 'Left-Amygdala',
        'Left-Accumbens-area', 'Right-Thalamus-Proper', 'R-Caudate', 'R-Putamen', 'R-Pallidum', 'R-Hippocampus',
        'R-Amygdala', 'R-Accumbens'];
    const { cortex, subcortex } = splitSubcortex(['7Networks_LH_Vis_1', ...sub], [9, ...sub.map((_, i) => i)]);
    assert.deepEqual(cortex, { names: ['7Networks_LH_Vis_1'], values: [9] });
    assert.equal(subcortex['L-Accumbens'], 6);
    assert.equal(subcortex['R-Thalamus'], 7);
    assert.equal(Object.keys(subcortex).length, 14);
});

test('splitSubcortex leaves a cortex-only table alone and rejects a partial subcortex', () => {
    const plain = splitSubcortex(['a', 'b'], [1, 2]);
    assert.equal(plain.subcortex, null);
    assert.equal(plain.complete, false);
    assert.throws(() => splitSubcortex(['a', 'L-Thalamus'], [1, 2]), /13 of 14 subcortical structures are missing/);
});

test('cerebellar cortex, brainstem and ventral DC rows are optional and take the LUT spellings', () => {
    const core = ['Thalamus', 'Caudate', 'Putamen', 'Pallidum', 'Hippocampus', 'Amygdala', 'Accumbens']
        .flatMap((s) => [`L-${s}`, `R-${s}`]);
    const extra = ['Left-Cerebellum-Cortex', 'Right-Cerebellum-Cortex', 'Brain-Stem', 'Left-VentralDC', 'R-VentralDC'];
    const all = splitSubcortex(['a', ...core, ...extra], [9, ...core.map(() => 1), 2, 3, 4, 5, 6]);
    assert.equal(all.complete, true);
    assert.deepEqual(all.cortex, { names: ['a'], values: [9] });
    assert.deepEqual(Object.fromEntries(['L-Cerebellum', 'R-Cerebellum', 'Brainstem', 'L-VentralDC', 'R-VentralDC']
        .map((k) => [k, all.subcortex[k]])), { 'L-Cerebellum': 2, 'R-Cerebellum': 3, Brainstem: 4, 'L-VentralDC': 5, 'R-VentralDC': 6 });
    // On their own they colour their meshes without making the table a complete whole-brain vector.
    const some = splitSubcortex(['a', 'Left-Cerebellum'], [1, 2]);
    assert.deepEqual(some.subcortex, { 'L-Cerebellum': 2 });
    assert.equal(some.complete, false);
    // They do not stand in for a missing core structure.
    assert.throws(() => splitSubcortex([...core.slice(1), ...extra], new Array(18).fill(1)),
        /1 of 14 subcortical structures are missing: L-Thalamus/);
    assert.throws(() => splitSubcortex(['Left-Cerebellum-Cortex', 'L-Cerebellum'], [1, 2]), /L-Cerebellum appears twice/);
});

test('namedValuesToParcelOrder can require every parcel', () => {
    const atlas = { names: ['a', 'b'], hemis: ['lh', 'rh'] };
    assert.throws(() => namedValuesToParcelOrder(['a'], [1], atlas, true), /1 of 2 parcels are missing/);
    assert.deepEqual([...namedValuesToParcelOrder(['a'], [1], atlas)], [1, 0]);
});
