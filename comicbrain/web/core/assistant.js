/**
 * assistant.js: the text round trip between a figure and an AI chat assistant. Pure.
 *
 * assistantPrompt() wraps the current recipe (the same figure.json that Copy CLI saves) in a
 * self-contained prompt that any chat assistant can follow. extractRecipe() finds the edit in
 * the assistant's reply, and recipeToConfig() merges it over the live config and validates the
 * result, so a malformed reply is rejected before anything on screen changes.
 *
 * Replies may be partial ({"style": {"outline": {"width": 2}}}) or a complete recipe; both
 * merge the same way. Only settings and file names go into the prompt: the maps themselves
 * never leave the browser.
 */
import { DEFAULTS, deepMerge, normalizeConfig } from './config-schema.js?v=hl-v1';
import { VIEWS, VIEW_ORDER } from './views.js?v=fslr-v2';

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Render keys a reply may change in the browser. The canvas follows the window and the pixel
// ratio follows the screen, so width/height/pixelRatio are recorded when a figure is exported
// (Copy CLI), not applied here. `colorbar` is returned separately, as a visibility request.
export const RENDER_KEYS = ['background', 'colorbarFont', 'colorbarFontSize', 'colorbarWidth', 'colorbarHeight'];
const KNOWN_RENDER = new Set([...Object.keys(DEFAULTS.render), ...RENDER_KEYS, 'width', 'height', 'pixelRatio']);
// Values the colour bar uses when config.render does not set them (see controls/colorbar.js).
// buildSpec writes them into every recipe, so a reply that repeats them is not a change.
const RENDER_FALLBACKS = { colorbarWidth: 240, colorbarHeight: 14 };
// Per-map keys that exist only in style.overlays[i], not in the global style.
const OVERLAY_ONLY = { hidden: false };

// --- prompt -------------------------------------------------------------------------------

/** True when `panel` shows exactly what the named view would give it. */
function matchesView(panel, name) {
    const v = VIEWS[name];
    const c = panel.content || {};
    if (!v || panel.camera?.plane !== v.plane) return false;
    const keys = ['roles', 'hemisphere', 'categories', 'anatomyCategories', 'voxelCategories', 'anatomyHemisphere'];
    return keys.every((k) => same(v.content[k] ?? null, c[k] ?? null))
        && (v.content.anatomyStyle ?? 'glass') === (c.anatomyStyle ?? 'glass');
}

/** Name every panel's view where one matches exactly, so an assistant edits views by name
 *  ("view": "anterior") instead of hand-editing cameras and content filters. Mutates. */
export function annotateViews(layout) {
    for (const p of layout?.panels || []) {
        if (p.view && VIEWS[p.view]) continue;
        const name = VIEW_ORDER.find((n) => matchesView(p, n));
        if (name) p.view = name;
    }
    return layout;
}

/** Colormap names, shortened to the base names when every one also has a reversed `_r` twin. */
function colormapList(names) {
    const all = [...names];
    if (!all.length) return 'any matplotlib colormap name';
    const base = all.filter((n) => !n.endsWith('_r'));
    return base.length && base.every((n) => all.includes(`${n}_r`))
        ? `${base.join(', ')}. Add _r to any name to reverse it (e.g. viridis_r).`
        : all.join(', ');
}

/** Two-space JSON with arrays of plain values kept on one line, which roughly halves a recipe.
 *  Safe because JSON.stringify never writes a raw newline inside a string. */
export function compactJSON(value) {
    return JSON.stringify(value, null, 2)
        .replace(/\[\n\s*([^[\]{}]*?)\n\s*\]/g, (_, inner) => `[${inner.replace(/\n\s*/g, ' ')}]`);
}

/**
 * The text a user pastes into a chat assistant. `recipe` is buildSpec()'s figure.json;
 * `request` is what the user asked for (it may be empty: they then type it after the prompt).
 */
export function assistantPrompt(recipe, { request = '', colormaps = [], views = VIEW_ORDER, atlases = [], surfaces = [] } = {}) {
    const r = clone(recipe) || {};
    if (r.layout) annotateViews(r.layout);
    const nMaps = (r.inputs || []).length;
    const ask = String(request || '').trim();
    const lines = [
        'Please edit my Comicbrain figure.',
        '',
        'Comicbrain draws glass-brain figures in the web browser. The JSON recipe at the end of this message sets the figure\'s look and layout. Change it to do what I ask, then reply with:',
        '1. one ```json code block holding only what you change, nested exactly as in the recipe, for example {"style": {"outline": {"width": 2}}}. I paste your whole reply back into Comicbrain, which reads that block and keeps everything you leave out.',
        '2. one or two short lines saying what you changed.',
        'Rules: edit only "style", "layout" and "render", never "template" or "inputs". If you change any panel, give the complete layout.panels list (a panel you leave out is removed). In style.overlays give one entry per map, in slot order, using {} for a map you do not change.',
        '',
        'FIELD GUIDE',
        `- Maps: ${nMaps ? `"inputs" lists the ${nMaps} loaded map${nMaps > 1 ? 's' : ''} (slot 1, 2, ...)` : 'no maps are loaded yet, so only the brain itself is drawn'}. The look of the map in slot k is style.overlays[k-1]. Its keys override the global style keys of the same name, so change a map's colours there.`,
        '- Per map: colormap (a name from the list below); colormapMode "auto" | "sequential" | "diverging"; threshold (hide values whose magnitude is below it; null = the threshold used when the map was loaded, and going lower cannot reveal more); clim [min, max] colour limits (null = automatic); positiveOnly true | false; gamma (colour-scale curve: 1 = linear, the default 0.5 lifts weak values up the scale); hidden true | false; voxel.representation "blocky" (voxel cubes) | "smooth" (smooth blobs) | "surface" (painted on the cortex); voxel.opacity 0..1; voxel.clusterMin (hide clusters smaller than this many voxels); voxel.edges.enabled; voxel.veil.strength 0..1 (fades far blobs toward voxel.veil.color); voxel.colorBy "peak" (default: strongest value along the line of sight through each blob, as in a glass-brain projection) | "surface" (the value under the blob surface, near the threshold at blob edges).',
        `- Brain: style.cortexSurface ${surfaces.length ? surfaces.map((s) => `"${s}"`).join(' | ') : '"pial" | "inflated"'} ("pial" is folded, "inflated" is smooth); style.glass.maxOpacity 0..2 (glass tint; 0 = clear); style.glass.color and style.anatomy.color (set both to recolour the brain); style.margin 0.8..1.1 (smaller packs brains closer); style.tilt.azimuth and style.tilt.elevation (oblique tilt in degrees; both 0 = straight on).`,
        '- Lines: style.outline.enabled; style.outline.width (line thickness in px, 0.3..8); style.outline.threshold 0.001..0.02 (higher = fewer and thinner fold lines); style.outline.stroke "tapered" (each line graded by the depth of its fold, thinning to a point) | "uniform" (round strokes of the full width); style.outline.color; style.outline.anatomyColor (subcortex lines; null = outline.color); style.outline.silhouette.color and .width (outer contour; null = same as the fold lines).',
        '- Highlight: style.highlight {enabled, threshold (null = the map threshold), color, width px, opacity, '
            + 'glow {radius mm, color, opacity}} outlines the part of a map on the cortical surface that passes the '
            + 'threshold, one outline round neighbouring regions, with an optional glow outside it.',
        `- Atlas borders: style.parcellation.enabled, .atlas${atlases.length ? ` (${atlases.map((a) => `"${a}"`).join(', ')})` : ''}, .color, .width, .maskMedialWall.`,
        '- Layout: every panel needs a unique "id", a "view" (from the list below; it sets the camera and what is shown, so change "view" rather than "camera" or "content"), and exactly one of "cell" or "place". layout.mode "grid": layout.grid {rows, cols, rowWeights, colWeights} and per panel cell {row, col} counted from 0, optional rowSpan and colSpan. layout.mode "free": per panel place {x, y, w, h} as fractions 0..1 of layout.canvas (origin top left; z orders overlaps) and optional rotate {yaw, pitch, roll} in degrees. framing.fit "shared" keeps every brain the same size; "auto" fills each panel.',
        '- Output: render.background "#rrggbb"; render.colorbar true | false (show the colour bars); render.colorbarFontSize.',
        '- Colours are "#rrggbb" strings.',
        '',
        'ALLOWED NAMES',
        `- colormap: ${colormapList(colormaps)}`,
        `- view: ${views.join(', ')}`,
        '',
        'CURRENT RECIPE',
        '```json',
        compactJSON(r),
        '```',
        '',
        `What I want: ${ask}`,
    ];
    return lines.join('\n') + (ask ? '\n' : '');
}

// --- reply --------------------------------------------------------------------------------

/** Remove // and /* comments and trailing commas outside strings: the usual ways an otherwise
 *  correct JSON block in a chat reply fails JSON.parse. */
export function relaxJSON(text) {
    let out = '', i = 0, inStr = false;
    while (i < text.length) {
        const ch = text[i], nx = text[i + 1];
        if (inStr) {
            if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; }
            if (ch === '"') inStr = false;
            out += ch; i++; continue;
        }
        if (ch === '"') { inStr = true; out += ch; i++; continue; }
        if (ch === '/' && nx === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
        if (ch === '/' && nx === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 2; continue; }
        if (ch === ',') {
            let j = i + 1;
            while (j < text.length && /\s/.test(text[j])) j++;
            if (text[j] === '}' || text[j] === ']') { i++; continue; }
        }
        out += ch; i++;
    }
    return out;
}

const RECIPE_KEYS = ['layout', 'style', 'render', 'template', 'inputs'];
const looksLikeRecipe = (x) => isObj(x) && RECIPE_KEYS.some((k) => k in x);
// A bare style fragment ({"outline": {...}}) is read as {"style": {...}}.
const looksLikeStyle = (x) => isObj(x) && Object.keys(x).length > 0
    && Object.keys(x).every((k) => k in DEFAULTS.style);

function parseLoose(text) {
    try { return JSON.parse(text); } catch { /* fall through */ }
    try { return JSON.parse(relaxJSON(text)); } catch { return undefined; }
}

function asRecipe(v) {
    if (looksLikeRecipe(v)) return v;
    if (looksLikeStyle(v)) return { style: v };
    return null;
}

/**
 * Find the edit in an assistant's reply: the last fenced code block that parses to a recipe
 * (assistants often show a fragment first and the answer last), else the first {...} span that
 * does. Throws an Error whose message can be shown to the user as is.
 */
export function extractRecipe(text) {
    const src = String(text || '').trim();
    if (!src) throw new Error('Paste the assistant\'s reply first.');
    const blocks = [...src.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((m) => m[1]);
    let sawJSON = false;
    for (const b of blocks.reverse()) {
        const v = parseLoose(b.trim());
        sawJSON ||= isObj(v);
        const r = asRecipe(v);
        if (r) return r;
    }
    const z = src.lastIndexOf('}');
    for (let a = src.indexOf('{'), tries = 0; a >= 0 && a < z && tries < 50; a = src.indexOf('{', a + 1), tries++) {
        const v = parseLoose(src.slice(a, z + 1));
        sawJSON ||= isObj(v);
        const r = asRecipe(v);
        if (r) return r;
    }
    if (sawJSON) throw new Error('The JSON in the reply has no "style", "layout" or "render" section. Ask the assistant to nest its changes as in the recipe.');
    throw new Error('No recipe found in the reply. Paste the assistant\'s whole answer, including its ```json block. If it has none, ask it to "reply with the changes as a json code block".');
}

// --- merge --------------------------------------------------------------------------------

/** Drop keys the schema does not have (assistants sometimes invent settings), noting each. */
function pruneUnknown(reply, known, path, dropped) {
    const out = {};
    for (const [k, v] of Object.entries(reply)) {
        if (!(k in known)) { dropped.push(`${path}.${k}`); continue; }
        out[k] = isObj(v) && isObj(known[k]) ? pruneUnknown(v, known[k], `${path}.${k}`, dropped) : v;
    }
    return out;
}

/** Per-map styles merge by position, so an entry that restates only some keys keeps the rest. */
function mergeStyle(current, reply, dropped) {
    const { overlays: ro, ...rest } = reply;
    const { overlays: _o, ...knownStyle } = deepMerge(DEFAULTS.style, current || {});
    const out = deepMerge(current || {}, pruneUnknown(rest, knownStyle, 'style', dropped));
    if (Array.isArray(ro)) {
        const cur = current?.overlays || [];
        out.overlays = Array.from({ length: Math.max(cur.length, ro.length) }, (_, i) => {
            if (!isObj(ro[i])) return clone(cur[i] || {});
            const known = deepMerge(deepMerge(knownStyle, OVERLAY_ONLY), cur[i] || {});
            return deepMerge(cur[i] || {}, pruneUnknown(ro[i], known, `style.overlays[${i}]`, dropped));
        });
    }
    return out;
}

/**
 * Replace the panel list, filling what assistants most often leave out: a panel with a known id
 * keeps the fields the reply omits, a missing id is invented, a camera edited without its view
 * still takes effect, the mode follows cell/place, and a grid grows to hold its cells.
 */
function mergeLayout(current, reply) {
    const L = deepMerge(current || {}, reply);
    if (!Array.isArray(reply.panels)) return L;
    if (!('mode' in reply)) {
        if (reply.panels.some((p) => p?.place)) L.mode = 'free';
        else if (reply.panels.some((p) => p?.cell)) L.mode = 'grid';
    }
    const byId = new Map((current?.panels || []).map((p) => [String(p.id), p]));
    const used = new Set();
    L.panels = reply.panels.filter(isObj).map((rp, i) => {
        let id = rp.id != null && rp.id !== '' ? String(rp.id) : `p${i + 1}`;
        while (used.has(id)) id = `${id}_${i + 1}`;
        used.add(id);
        const old = byId.get(id);
        const p = old ? deepMerge(old, rp) : clone(rp);
        p.id = id;
        // A panel sits in a grid cell or at a free-canvas place, never both: the reply's choice wins.
        if (rp.cell) delete p.place;
        else if (rp.place) { delete p.cell; delete p.rowSpan; delete p.colSpan; }
        // A stored view overrides the camera plane, so a plane changed on its own would be lost.
        const plane = rp.camera?.plane;
        if (old && plane && plane !== old.camera?.plane && (rp.view == null || rp.view === old.view)) {
            if (VIEWS[plane]) p.view = plane; else delete p.view;
        }
        const v = p.view && VIEWS[p.view];
        const viewChanged = !old || old.view !== p.view;
        if (v && viewChanged && (rp.title == null || rp.title === old?.title)) p.title = v.title;
        return p;
    });
    if (L.mode !== 'free') {
        const cells = L.panels.filter((p) => p.cell);
        if (cells.length) {
            const given = isObj(reply.grid);
            const g = { ...(L.grid || {}) };
            const rows = Math.max(given ? g.rows || 1 : 1, ...cells.map((p) => (p.cell.row | 0) + (p.rowSpan || 1)));
            const cols = Math.max(given ? g.cols || 1 : 1, ...cells.map((p) => (p.cell.col | 0) + (p.colSpan || 1)));
            const weights = (w, n) => (Array.isArray(w) && w.length === n ? w : Array(n).fill(1));
            L.grid = { ...g, rows, cols, rowWeights: weights(g.rowWeights, rows), colWeights: weights(g.colWeights, cols) };
        }
    }
    return L;
}

/**
 * Merge a reply's recipe over the live config and validate it. Returns the new config (the
 * live one is not touched), a colour-bar visibility request (null = unchanged), warnings, and
 * the changes made. Throws on anything that would not render; the message lists what is wrong.
 */
export function recipeToConfig(recipe, current, { nOverlays = 0 } = {}) {
    if (!looksLikeRecipe(recipe)) throw new Error('That JSON is not a Comicbrain recipe: it has no "style", "layout" or "render" section.');
    const base = clone(current);
    annotateViews(base.layout);
    const next = clone(base);
    const warnings = [];
    const dropped = [];
    if (isObj(recipe.style)) next.style = mergeStyle(base.style, recipe.style, dropped);
    if (isObj(recipe.layout)) next.layout = mergeLayout(base.layout, recipe.layout);
    let colorbar = null;
    if (isObj(recipe.render)) {
        const now = { ...RENDER_FALLBACKS, ...base.render };
        for (const k of RENDER_KEYS)
            if (recipe.render[k] !== undefined && !same(recipe.render[k], now[k])) next.render[k] = recipe.render[k];
        if (typeof recipe.render.colorbar === 'boolean') colorbar = recipe.render.colorbar;
        for (const k of Object.keys(recipe.render)) if (!KNOWN_RENDER.has(k)) dropped.push(`render.${k}`);
    }
    if (dropped.length)
        warnings.push(`Ignored ${dropped.length === 1 ? 'a setting' : 'settings'} Comicbrain does not have: ${dropped.join(', ')}.`);
    if (recipe.template !== undefined && !same(recipe.template, current.template))
        warnings.push('The template cannot be changed here, so "template" was left as it was.');
    if (Array.isArray(recipe.inputs) && recipe.inputs.length !== nOverlays)
        warnings.push(`The reply lists ${recipe.inputs.length} input${recipe.inputs.length === 1 ? '' : 's'} but ${nOverlays} map${nOverlays === 1 ? ' is' : 's are'} loaded. Map styles were applied by position.`);
    let config;
    try { config = normalizeConfig(next); } catch (e) {
        throw new Error(String(e.message || e).replace(/^Invalid config:\s*/, 'The edit would not render:\n'));
    }
    const before = normalizeConfig(base);
    const changes = diffPaths({ layout: before.layout, style: before.style, render: before.render },
        { layout: config.layout, style: config.style, render: config.render });
    return { config, colorbar, warnings, changes };
}

// --- summary ------------------------------------------------------------------------------

/** Leaf-level differences between two JSON values, as {path, from, to}. Arrays of objects of
 *  equal length are compared by index; any other array change is reported once, whole. */
export function diffPaths(a, b, path = '', out = []) {
    if (same(a, b)) return out;
    if (isObj(a) && isObj(b)) {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
            diffPaths(a[k], b[k], path ? `${path}.${k}` : k, out);
    } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.some(isObj)) {
        a.forEach((x, i) => diffPaths(x, b[i], `${path}[${i}]`, out));
    } else {
        out.push({ path, from: a, to: b });
    }
    return out;
}

const show = (v) => {
    if (v === undefined) return 'default';
    const s = JSON.stringify(v);
    return s.length > 40 ? `${s.slice(0, 37)}...` : s;
};

/** Readable change lines, at most `limit` of them. A panel list of a new length is one line. */
export function describeChanges(changes, limit = 10) {
    const lines = changes.map(({ path, from, to }) => {
        if (Array.isArray(from) && Array.isArray(to) && path === 'layout.panels')
            return `layout.panels: ${from.length} → ${to.length} panels`;
        return `${path}: ${show(from)} → ${show(to)}`;
    });
    return lines.length > limit ? [...lines.slice(0, limit), `...and ${lines.length - limit} more`] : lines;
}

/**
 * Make `target` deep-equal to `src` while keeping the identity of every nested object the two
 * share. The controls hold references into config.style, so replacing those objects would leave
 * a slider writing to a copy the renderer no longer reads.
 */
export function syncInPlace(target, src) {
    for (const k of Object.keys(target)) if (!(k in src)) delete target[k];
    for (const [k, v] of Object.entries(src)) {
        if (isObj(v) && isObj(target[k])) syncInPlace(target[k], v);
        else target[k] = clone(v);
    }
    return target;
}
