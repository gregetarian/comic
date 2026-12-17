/**
 * asset-loader.js — static/in-browser variant.
 *
 * Two responsibilities, split because the data now comes from two places:
 *   loadBaseScene(base)  — the FIXED fsaverage template (cortex + subcortical),
 *                          baked to GLB and loaded once, exactly as the server app did.
 *   buildOverlayMeshes() — the PER-UPLOAD overlay, built straight into THREE
 *                          BufferGeometries from the Pyodide pipeline's raw arrays
 *                          (no GLB, no trimesh round-trip).
 *
 * Every mesh is tagged with the same metadata the renderer expects
 * (role / hemisphere / structure / category / variant), so renderer.js is verbatim.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js?v=depth-auto-v3';
import { hemiOfCategory, categoryOfStructure } from '../core/mesh-meta.js?v=thr-v1';
import { asF32, asU32, sliceBuffers } from '../core/buffers.js?v=depth-auto-v3';
import { validateTemplateBundle } from '../core/template-bundle.js?v=depth-auto-v3';
import { nearestSourceMap, upsampleLabels } from '../core/parcel-resample.js?v=fslr-v2';

const gltfLoader = new GLTFLoader();

// GitHub Pages occasionally returns a transient 502/503 for an otherwise healthy binary asset.
// GLTFLoader's built-in FileLoader fails immediately, which used to abort the entire template for
// one brief CDN miss. Fetch explicitly, retry only transient failures, then parse the self-contained
// GLB in memory. `cache: reload` prevents a cached 503 response from defeating the retries.
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function fetchStaticAsset(url, attempts = 3) {
    let last;
    for (let attempt = 0; attempt < attempts; attempt++) {
        try {
            const r = await fetch(url, { cache: attempt ? 'reload' : 'default' });
            if (r.ok) return r.arrayBuffer();
            last = new Error(`${r.status} ${r.statusText || 'HTTP error'}`);
            if (![408, 425, 429, 500, 502, 503, 504].includes(r.status)) break;
        } catch (err) { last = err; }
        if (attempt + 1 < attempts) await wait(250 * (attempt + 1));
    }
    throw new Error(`Could not load ${url} after ${attempts} attempts: ${last?.message || last}`);
}
async function loadGLB(url) {
    const data = await fetchStaticAsset(url);
    const resourcePath = url.slice(0, url.lastIndexOf('/') + 1);
    return new Promise((resolve, reject) => gltfLoader.parse(data, resourcePath, resolve, reject));
}

function firstMesh(obj) {
    if (obj.isMesh) return obj;
    for (const c of obj.children) { const m = firstMesh(c); if (m) return m; }
    return null;
}

function bboxOf(mesh) {
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox;
    return { min: [bb.min.x, bb.min.y, bb.min.z], max: [bb.max.x, bb.max.y, bb.max.z] };
}

/** Per-vertex value attribute (drives threshold + JS colorization) + writable colour. */
function attachValues(geometry, values) {
    geometry.setAttribute('aValue', new THREE.BufferAttribute(values, 1));
    const n = geometry.attributes.position.count;
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    return values;
}

/** Per-vertex cluster size (live cluster-extent filter). */
function attachClusters(geometry, clusters) {
    const n = geometry.attributes.position.count;
    const arr = new Float32Array(n);
    if (clusters && clusters.length === n) arr.set(clusters);
    else arr.fill(1e9);   // unknown ⇒ never hidden by the cluster threshold
    geometry.setAttribute('aClusterSize', new THREE.BufferAttribute(arr, 1));
}

/** Load the fixed cortex + subcortical template from baked GLBs under `base`. */
// Anatomy volume for the scissor cut-cap (bake_anatomy): fetch the gzipped uint8 3D texture +
// its sidecar, gunzip in-browser (DecompressionStream), and hand back {data,dims,affine}. Memoised
// so it's fetched once per session and survives engine rebuilds. Throws if the asset isn't baked.
let _anatCache = null;
// Bump when the baked anatomy asset changes (resolution/content) — the query string busts any
// stale copy in the browser's HTTP cache (e.g. a prior 128^3 bake), independent of server headers.
const ANAT_VER = 'afni-mni2009c-1mm-v7';
export function loadAnatomyVolume(base = 'data/', bundle = null) {
    if (!_anatCache) _anatCache = (async () => {
        const asset = bundle?.anatomy || {};
        const metaPath = asset.meta || 'anat.json', dataPath = asset.data || 'anat_uint8.bin.gz';
        const meta = await fetch(base + metaPath + '?' + ANAT_VER).then((r) => { if (!r.ok) throw new Error(`anatomy asset not baked (${metaPath} missing)`); return r.json(); });
        const gz = await fetch(base + dataPath + '?' + ANAT_VER).then((r) => r.arrayBuffer());
        const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
        const buf = await new Response(stream).arrayBuffer();
        return { data: new Uint8Array(buf), dims: meta.dims, affine: meta.affine,
                 channels: meta.channels || 1, transformId: meta.transformId || asset.transformId || null };
    })();
    return _anatCache;
}

// Parcellations (comicbrain/parcels.py bakes these). Same shape as loadAnatomyVolume — memoised
// promise, sidecar JSON + gzipped binary, native DecompressionStream, loud on a missing asset —
// but keyed by atlas name so several can coexist. ~26–103 kB each, so they are fetched on demand
// rather than shipped inside the 7 MB cortex GLBs.
const _parcelCache = new Map();
let _parcelIndex = null;
const _parcelNearest = new WeakMap();   // pial BufferGeometry -> Map<sourceN, Uint32Array>
const PARCEL_VER = 'fsaverage-ico7-v2';

function cortexGeometry(sceneModel, hemi) {
    return sceneModel?.meshes?.find((tm) =>
        tm.meta?.role === 'cortex' && tm.meta?.hemisphere === hemi && tm.meta?.variant === 'pial')?.mesh?.geometry || null;
}

function expandInlineLabels(meta, hemi, sceneModel) {
    const raw = new Int16Array(meta.sourceLabels?.[hemi] || []);
    if (!raw.length) throw new Error(`parcellation has no ${hemi} labels`);
    if (raw.length === meta.nverts) return raw;

    const geo = cortexGeometry(sceneModel, hemi);
    const pos = geo?.attributes?.position?.array;
    if (!geo || !pos)
        throw new Error(`parcellation '${meta.label || ''}' needs the loaded fsaverage cortex to expand ${raw.length} source vertices`);
    if (geo.attributes.position.count !== meta.nverts)
        throw new Error(`parcellation targets ${meta.nverts} vertices but Comicbrain's ${hemi} cortex has ${geo.attributes.position.count}`);

    const sourceN = meta.sourceNverts || raw.length;
    if (raw.length !== sourceN)
        throw new Error(`parcellation ${hemi} label vector has ${raw.length} values; expected ${sourceN}`);

    let byN = _parcelNearest.get(geo);
    if (!byN) { byN = new Map(); _parcelNearest.set(geo, byN); }
    let nearest = byN.get(sourceN);
    if (!nearest) {
        nearest = nearestSourceMap(pos, sourceN);
        byN.set(sourceN, nearest);
    }
    return upsampleLabels(raw, nearest);
}

/** {version, atlases:{name:{label,nparcels,…}}} — what this install can draw. */
export function loadParcellationIndex(base = 'data/') {
    if (!_parcelIndex) _parcelIndex = fetch(base + 'parcels/index.json?' + PARCEL_VER)
        .then((r) => (r.ok ? r.json() : { version: PARCEL_VER, atlases: {} }));
    return _parcelIndex;
}

/** One atlas → {lh, rh} Int16Array per-vertex labels (-1 = medial wall), + names/colors.
 *
 * Most atlases ship as full ico7 gzip payloads. Compact bundled atlases (currently DK68) may
 * instead embed an fsaverage5 label vector in the JSON sidecar; those are expanded lazily against
 * the already-loaded pial mesh, using the same nearest-neighbour rule as the Python pipeline.
 */
export function loadParcellation(name, base = 'data/', sceneModel = null) {
    if (!_parcelCache.has(name)) _parcelCache.set(name, (async () => {
        const meta = await fetch(`${base}parcels/${name}.json?${PARCEL_VER}`)
            .then((r) => { if (!r.ok) throw new Error(`parcellation '${name}' is not available`); return r.json(); });

        let lh, rh;
        if (meta.sourceLabels) {
            lh = expandInlineLabels(meta, 'lh', sceneModel);
            rh = expandInlineLabels(meta, 'rh', sceneModel);
        } else {
            const response = await fetch(`${base}parcels/${name}.bin.gz?${PARCEL_VER}`);
            if (!response.ok) throw new Error(`parcellation '${name}' is not baked — run: comicbrain parcels bake ${name}`);
            const gz = await response.arrayBuffer();
            const buf = await new Response(new Blob([gz]).stream()
                .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
            const cut = (h) => new Int16Array(buf.slice(meta[h][0], meta[h][0] + meta[h][1]));
            lh = cut('lh'); rh = cut('rh');
        }
        return { lh, rh, names: meta.names, colors: meta.colors, hemis: meta.hemis,
                 networks: meta.networks, nverts: meta.nverts, sourceNverts: meta.sourceNverts || meta.nverts };
    })());
    return _parcelCache.get(name);
}

// Landmark sulci (comicbrain/landmarks.py bakes data/landmarks/<mesh>.{json,bin.gz}): a code per
// vertex, 1 central sulcus, 2 lateral fissure, 3 circular sulcus of the insula, 4 insula, 0 none.
// Unless style.outline.sulci is 'all', a very inflated shell draws lines only where aLandmark is
// above 0 (passes.js, makeCortexDepthMaterial): fundi and fold edges in LANDMARK_SULCI (1), fold
// edges alone in LANDMARK_EDGES (0.5), so the lobes' edges over the insula, the floor of the
// lateral fissure, are drawn but the insula's own sulci are not. A shell without the attribute
// draws every sulcus.
const LANDMARK_VER = 'destrieux2009-v1';
export const LANDMARK_SULCI = [1, 2, 3], LANDMARK_EDGES = [4];
const _landmarkCache = new Map();
export function loadLandmarks(mesh, base = 'data/') {
    const key = base + mesh;
    if (!_landmarkCache.has(key)) _landmarkCache.set(key, (async () => {
        const meta = await fetch(`${base}landmarks/${mesh}.json?${LANDMARK_VER}`)
            .then((r) => { if (!r.ok) throw new Error(`no landmark sulci for mesh '${mesh}'`); return r.json(); });
        const gz = await fetchStaticAsset(`${base}landmarks/${mesh}.bin.gz?${LANDMARK_VER}`);
        const buf = await new Response(new Blob([gz]).stream()
            .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const cut = ([off, len]) => new Uint8Array(buf.slice(off, off + len));
        return { meta, lh: cut(meta.lh), rh: cut(meta.rh) };
    })());
    return _landmarkCache.get(key);
}

// A landmark sulcus's fold edge can fall just beyond its label, on the rim that hides it or the far
// wall past it, so fold edges are kept up to this far beyond the labels, measured along the very
// inflated surface (its edge lengths).
const LANDMARK_EDGE_MM = 3;

/** Set to 0.5 each vertex of `on` (aLandmark) within LANDMARK_EDGE_MM of one above 0, along the
 *  mesh's edges: the length of the shortest path, found by relaxing every edge until none shortens. */
function widenLandmarks(on, geo) {
    const pos = geo.attributes.position.array, idx = geo.index.array, n = on.length;
    const len = new Float32Array(idx.length);       // edge t+k runs from idx[t+k] to idx[t+(k+1)%3]
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
        const a = 3 * idx[t + k], b = 3 * idx[t + (k + 1) % 3];
        len[t + k] = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
    }
    const dist = new Float32Array(n).fill(Infinity);
    for (let i = 0; i < n; i++) if (on[i] > 0) dist[i] = 0;
    for (let changed = true, pass = 0; changed && pass < 100; pass++) {
        changed = false;
        for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
            const a = idx[t + k], b = idx[t + (k + 1) % 3], d = len[t + k];
            if (dist[a] + d < dist[b] && dist[a] + d <= LANDMARK_EDGE_MM) { dist[b] = dist[a] + d; changed = true; }
            else if (dist[b] + d < dist[a] && dist[b] + d <= LANDMARK_EDGE_MM) { dist[a] = dist[b] + d; changed = true; }
        }
    }
    for (let i = 0; i < n; i++) if (on[i] === 0 && dist[i] <= LANDMARK_EDGE_MM) on[i] = 0.5;
}

/** Set aLandmark (1 in a landmark sulcus, 0.5 in the insula or within LANDMARK_EDGE_MM of a
 *  landmark, else 0) on each of `byHemi`'s geometries (hemi -> BufferGeometry) from the mesh's
 *  landmark labels. Without them, the geometries are left as they are, with a warning, and their
 *  shells draw every sulcus. */
async function attachLandmarks(mesh, byHemi, base) {
    let lm;
    try { lm = await loadLandmarks(mesh, base); }
    catch (err) { console.warn(`Landmark sulci unavailable (${err.message}); very inflated shells draw every sulcus.`); return; }
    for (const [hemi, geo] of Object.entries(byHemi)) {
        const codes = lm[hemi];
        if (!geo || !codes || codes.length !== geo.attributes.position.count) continue;
        const on = new Float32Array(codes.length);
        for (let i = 0; i < codes.length; i++)
            on[i] = LANDMARK_SULCI.includes(codes[i]) ? 1 : LANDMARK_EDGES.includes(codes[i]) ? 0.5 : 0;
        if (geo.index) widenLandmarks(on, geo);
        geo.setAttribute('aLandmark', new THREE.BufferAttribute(on, 1));
        geo.userData.landmarkKey = hemi === 'rh' ? 1 : 0;     // tells the hemispheres' folds apart
    }
}

// Template surfaces fetched on first use instead of at start-up: each is two ~7 MB GLBs that most
// figures never show. loadBaseScene lists them in `lazySurfaces`; loadSurfaceVariant fetches one.
export const LAZY_SURFACES = ['veryinflated'];

/** The {mesh, meta, values, aabb} entry for one template cortex GLB. */
function cortexEntry(mesh, variant, hemi) {
    if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
    return { mesh, values: null, aabb: bboxOf(mesh), meta: { role: 'cortex', hemisphere: hemi,
        structure: `cortex_${hemi}`, category: `${hemi}_cortex`, variant } };
}

export async function loadBaseScene(base = 'data/') {
    const manifest = await fetch(base + 'scene.json').then((r) => r.json());
    const checked = validateTemplateBundle(manifest);
    if (!checked.ok) throw new Error('Invalid template bundle:\n  ' + checked.errors.join('\n  '));
    const templateBundle = checked.bundle;
    const meshes = [];
    const push = (mesh, meta, values = null) => {
        if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
        meshes.push({ mesh, meta, values, aabb: bboxOf(mesh) });
    };

    // Keep the historical pial/inflated, lh/rh creation order exactly: transparent/depth-tied
    // rendering uses stable object IDs as its final sort key, so changing load order can thicken
    // thousands of outline pixels even when the added variants are hidden. Extra variants load
    // afterward and therefore cannot perturb existing unsliced/headless output.
    const surfaces = templateBundle.surfaces || {};
    const lazySurfaces = Object.fromEntries(LAZY_SURFACES.filter((v) => surfaces[v]).map((v) => [v, { ...surfaces[v] }]));
    const coreVariants = ['pial', 'inflated'].filter((v) => surfaces[v]);
    const extraVariants = Object.keys(surfaces).filter((v) => !coreVariants.includes(v) && !lazySurfaces[v]);
    const ordered = [];
    for (const hemi of ['lh', 'rh']) for (const variant of coreVariants) {
        const path = surfaces[variant]?.[hemi];
        if (path) ordered.push([variant, hemi, path]);
    }
    for (const variant of extraVariants) for (const hemi of ['lh', 'rh']) {
        const path = surfaces[variant]?.[hemi];
        if (path) ordered.push([variant, hemi, path]);
    }
    for (const [variant, hemi, path] of ordered)
        meshes.push(cortexEntry(firstMesh((await loadGLB(base + path)).scene), variant, hemi === 'lh' ? 'lh' : 'rh'));
    for (const [name, info] of Object.entries(manifest.subcortical || {})) {
        const m = firstMesh((await loadGLB(base + info.mesh)).scene);
        const cat = categoryOfStructure(name);
        // show 'valued': drawn only while a parcel table gives the structure a value (renderer.js).
        push(m, { role: 'anatomy', hemisphere: hemiOfCategory(cat), structure: name, category: cat, variant: null,
                  ...(info.show === 'valued' ? { onlyValued: true } : {}) });
    }
    return { meshes, manifest, templateBundle, lazySurfaces, base };
}

/** Fetch one of the template's first-use surfaces (LAZY_SURFACES) and add its meshes to
 *  `baseScene.meshes`, so every later engine build includes them. Resolves true once they are in,
 *  false if the template has no such surface. Each variant is fetched once. */
export function loadSurfaceVariant(baseScene, variant) {
    const loading = (baseScene.surfaceLoads ||= {});
    if (!loading[variant]) {
        const paths = baseScene.lazySurfaces?.[variant];
        loading[variant] = !paths ? Promise.resolve(false) : (async () => {
            const got = [];
            for (const hemi of ['lh', 'rh'])
                if (paths[hemi]) got.push(cortexEntry(firstMesh((await loadGLB(baseScene.base + paths[hemi])).scene), variant, hemi));
            // The bundled fsaverage has landmark sulci; another template's very inflated shell has none.
            if (variant === 'veryinflated' && /^fsaverage/.test(baseScene.templateBundle?.id || ''))
                await attachLandmarks('fsaverage', Object.fromEntries(got.map((e) => [e.meta.hemisphere, e.mesh.geometry])), baseScene.base);
            baseScene.meshes.push(...got);
            delete baseScene.lazySurfaces[variant];
            return true;
        })();
    }
    return loading[variant];
}

// Alternative cortical meshes (comicbrain/fslr.py bakes data/fslr32k/). A map computed on HCP fs_LR
// 32k is painted on that mesh vertex-for-vertex, so the SHELL it lies on must be that mesh too.
// One gzipped sidecar holds, per hemisphere, the midthickness and inflated vertices plus the
// shared faces; the pipeline reads the same file. Returned meshes are tagged exactly like the
// template's cortex GLBs (role/hemisphere/variant), so the engine needs no special case: the
// midthickness stands in for both 'pial' and 'white' (fs_LR ships no group pial/white pair).
const _cortexMeshCache = new Map();
const CORTEX_MESH_VER = 'fslr32k-midthickness-v1';
export function loadCortexMesh(id, base = 'data/') {
    if (!_cortexMeshCache.has(id)) _cortexMeshCache.set(id, (async () => {
        const meta = await fetch(`${base}${id}/cortex.json?${CORTEX_MESH_VER}`)
            .then((r) => { if (!r.ok) throw new Error(`cortical mesh '${id}' is not bundled with this template`); return r.json(); });
        const gz = await fetchStaticAsset(`${base}${id}/cortex.bin.gz?${CORTEX_MESH_VER}`);
        const buf = await new Response(new Blob([gz]).stream()
            .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const cut = ([off, len]) => buf.slice(off, off + len);
        // 'veryinflated' is an extra variant: it simply appears in the surface menu.
        const extra = ['veryinflated'].filter((v) => meta.lh?.[v] || meta.rh?.[v]);
        const byVariant = { pial: {}, inflated: {}, ...Object.fromEntries(extra.map((v) => [v, {}])) };
        for (const hemi of ['lh', 'rh']) {
            const h = meta[hemi];
            if (!h) continue;
            const index = new THREE.BufferAttribute(new Uint32Array(cut(h.faces)), 1);
            for (const variant of ['pial', 'inflated', ...extra]) {
                if (!h[variant]) continue;
                const g = new THREE.BufferGeometry();
                g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cut(h[variant])), 3));
                g.setIndex(index);
                g.computeVertexNormals();
                byVariant[variant][hemi] = g;
            }
        }
        if (byVariant.veryinflated) await attachLandmarks(id, byVariant.veryinflated, base);
        // Same creation order as loadBaseScene: (pial, inflated) per hemisphere, then white.
        const meshes = [];
        const push = (variant, hemi, geometry) => {
            if (!geometry) return;
            const mesh = new THREE.Mesh(geometry);
            meshes.push({ mesh, values: null, aabb: bboxOf(mesh),
                meta: { role: 'cortex', hemisphere: hemi, structure: `cortex_${hemi}`,
                        category: `${hemi}_cortex`, variant, cortexMesh: id } });
        };
        for (const hemi of ['lh', 'rh']) for (const variant of ['pial', 'inflated']) push(variant, hemi, byVariant[variant][hemi]);
        for (const hemi of ['lh', 'rh']) push('white', hemi, byVariant.pial[hemi]);
        for (const variant of extra) for (const hemi of ['lh', 'rh']) push(variant, hemi, byVariant[variant][hemi]);
        return { id, meta, meshes };
    })());
    return _cortexMeshCache.get(id);
}

/** Fetch a static overlay's `.bin` and slice it back into per-buffer Uint8Arrays via
 *  the meta's `bufferLayout` ([offset,length] per buffer index). Used for the baked
 *  demo (data/demo/) and for the CLI render (one overlay_<i>.bin) — the same arrays a
 *  live Pyodide upload produces, so all three paths feed buildOverlayMeshes() identically. */
export async function loadOverlayArrays(base, meta, cacheTag = '') {
    const file = meta.buffersFile || 'buffers.bin';
    const sep = file.includes('?') ? '&' : '?';
    const url = base + file + (cacheTag ? `${sep}${cacheTag}` : '');
    const buf = await fetch(url).then((r) => r.arrayBuffer());
    return sliceBuffers(buf, meta.bufferLayout);
}

/** Build one overlay's tagged THREE meshes from the Pyodide pipeline output.
 *  @param meta    one overlay's meta object (from pipeline.process_nifti)
 *  @param buffers array of Uint8Array, indexed by meta.structures[cat][variant].{pos,idx,val,clu}
 *  @param oi      overlay index (display row / layer)
 *  @returns array of { mesh, meta, values, aabb } tagged like the GLB overlay meshes */
export function buildOverlayMeshes(meta, buffers, oi) {
    const out = [];
    for (const [cat, variants] of Object.entries(meta.structures || {})) {
        // Label atlases can have many mesh entries per anatomical bucket (one per parcel).
        // Their object key is unique geometry; `category` stays the standard cortex/subcortex tag
        // used by panel visibility.
        const category = variants.category || cat;
        const hemi = variants.hemisphere || hemiOfCategory(category);
        for (const variant of ['blocky', 'smooth']) {
            const d = variants[variant];
            if (!d) continue;
            const positions = asF32(buffers[d.pos]);
            const index = asU32(buffers[d.idx]);
            const values = asF32(buffers[d.val]);
            const clusters = asF32(buffers[d.clu]);

            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            g.setIndex(new THREE.BufferAttribute(index, 1));
            attachValues(g, values);
            attachClusters(g, clusters);
            g.computeVertexNormals();

            const mesh = new THREE.Mesh(g);   // material assigned by the engine
            out.push({
                mesh,
                meta: { role: 'voxel', overlay: oi, hemisphere: hemi, structure: `${meta.name}_${cat}`, category, variant },
                values,
                aabb: bboxOf(mesh),
            });
        }
    }
    // Surface-projection meshes (M8): the cortex sheet per hemi, sampled from this volume. Same
    // voxel role + per-vertex aValue path (so recolor colours them through the LUT), variant
    // 'surface' (shown only when representation === 'surface'), + an aCurv attribute for the
    // surface material's curvature-grey fallback below threshold.
    for (const hemi of ['lh', 'rh']) {
        const d = meta.surface && meta.surface[hemi];
        if (!d) continue;
        const values = asF32(buffers[d.val]);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(asF32(buffers[d.pos]), 3));
        g.setIndex(new THREE.BufferAttribute(asU32(buffers[d.idx]), 1));
        attachValues(g, values);
        attachClusters(g, asF32(buffers[d.clu]));
        g.setAttribute('aCurv', new THREE.BufferAttribute(asF32(buffers[d.crv]), 1));
        // 1 = show. An atlas overwrites this with its cortex mask (see renderer.setParcellation).
        g.setAttribute('aMask', new THREE.BufferAttribute(new Float32Array(values.length).fill(1), 1));
        // 1 = this vertex carries no measurement (drawn in the no-data grey). Staged only by maps
        // that have such vertices; otherwise all zero.
        const noData = d.nodata != null ? asF32(buffers[d.nodata]) : new Float32Array(values.length);
        g.setAttribute('aNoData', new THREE.BufferAttribute(noData, 1));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g);
        out.push({
            mesh,
            meta: { role: 'voxel', overlay: oi, hemisphere: hemi,
                    structure: `${meta.name}_${hemi}_cortex`, category: `${hemi}_cortex`, variant: 'surface',
                    // A native surface overlay (process_surface) has ONLY this variant — no blocky/smooth.
                    // Tagging it lets visibility force the 'surface' gate so it always shows.
                    surfaceOnly: !!meta.surfaceOnly,
                    ...(meta.cortexMesh ? { cortexMesh: meta.cortexMesh } : {}) },
            values,
            aabb: bboxOf(mesh),
        });
    }
    return out;
}

/** Rehydrate the compact two-channel statistical texture retained by process_nifti.
 *  Channel R is the thresholded value and G is cluster size; the descriptor's affine
 *  maps texture voxels into the same world space as the cortex and baked T1. */
export function buildCutVolume(meta, buffers) {
    const d = meta && meta.cutVolume;
    if (!d || d.buffer == null || !buffers[d.buffer]) return null;
    return {
        data: asF32(buffers[d.buffer]),
        dims: d.dims,
        affine: d.affine,
        channels: d.channels || 2,
        order: d.order || 'x-fastest-interleaved',
    };
}
