/**
 * passes.js — depth-edge outline pass + its depth materials. Browser side.
 *
 * Renders a layer's view-space depth into a device-resolution target, then screen-space quads
 * turn it into lines. The cortex and subcortex lines are STROKES: a mark pass finds the boundary
 * points (folds, region borders, the silhouette), a few passes tidy them, and a stroke pass draws a
 * round brush along them (see "Stroked outlines" below). Per-overlay passes draw faint voxel edges
 * with the four-tap test (outlineFrag) and threshold-aware depth materials, so those edges track
 * the live slider.
 *
 * LINE WIDTH (uLineWidth) is the stroke's full thickness in output pixels (device px at the
 * render's pixel ratio), the same across and along the panel and in every grid. Each panel's
 * view is drawn over the WHOLE canvas-sized depth target, so one target texel is a different
 * fraction of a panel pixel across and up (in a 1×2 grid, half a pixel across and a whole one
 * up). The shaders therefore step in PANEL pixels (uPanelPx, set per panel by update()), never
 * in target texels: stepping in texels made a 1×2 figure's horizontal lines twice as thick as
 * its vertical ones, and thinned every line as panels were added.
 *
 * DEPTH-TARGET ENCODING (every material that writes into one of these targets):
 *   R = view-space depth / 500   (the cut cap writes it NEGATED, as its own marker)
 *   G = 1.0 where geometry was drawn, 0.0 where it was not  ← the COVERAGE flag
 *   B = 1.0 where that geometry is a painted SURFACE SHEET (a map drawn on the cortex), else 0
 * The targets are cleared to DEPTH_CLEAR (R=1 "far", G=0 "empty") rather than to the
 * figure's background colour, so "is this pixel background?" is an exact G test instead
 * of a guess about the clear colour. That is what lets the outer silhouette be separated
 * from the interior folds (uBgMode), and it is why a dark `render.background` no longer
 * makes the clip test read the empty background as a surface sitting in front.
 */
import * as THREE from 'three';
import { sliceUniforms, SLICE_FRAG_PARS, SLICE_VERT_PARS, SLICE_VERT_ASSIGN, CRISP_VERT_PARS, CRISP_VERT_ASSIGN, CRISP_FRAG_PARS } from './materials.js?v=hl-v1';

/** Clear colour for every depth target: red = (R 1, G 0) = "far, no coverage".
 *  A colour primary is a fixed point of the sRGB transfer function, so it survives
 *  whichever colour space three.js picks for the clear regardless of render target. */
export const DEPTH_CLEAR = new THREE.Color(1, 0, 0);
const _prevClear = new THREE.Color();   // scratch for save/restore around a depth-target clear

/** How much nearer (view depth / 500, so 1 = 500 mm) another surface must be to hide a line: 0.4 mm,
 *  rounding only. Hard occluders (negative clip depth) always use it. */
export const LINE_DEPTH_TOL = 0.0008;
/** The same for a statistical blob in front of a CORTEX line: 3 mm, about the thickness of the
 *  cortical ribbon. A smoothed map's threshold surface reaches a millimetre or two out of the grey
 *  matter it lies in, and the template surface and the volume never agree to the millimetre, so with
 *  the 0.4 mm rule a blob in the cortex itself broke the lines over it. A blob that really lies in
 *  front of the cortex (outside the brain, or in front of a cut-away surface) still hides them. */
export const CORTEX_LINE_VOXEL_TOL = 0.006;

const screenQuadVert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }`;

// Cortex-outline depth material — sliced so the silhouette follows a Free Canvas cut.
const depthVert = `varying float vDepth;
${SLICE_VERT_PARS}
void main(){ vec4 p = modelViewMatrix*vec4(position,1.); vDepth = -p.z; ${SLICE_VERT_ASSIGN} gl_Position = projectionMatrix*p; }`;
const depthFrag = `varying float vDepth;
${SLICE_FRAG_PARS}
void main(){ if (gbSliceDiscard(vWorldPos)) discard; gl_FragColor = vec4(vDepth/500.,1.,0.,1.); }`;

/** Plain depth material — writes view-Z/500, slice-aware, NO threshold. Used for the
 *  cortex silhouette, and reusable to fold an opaque surface (e.g. the opaque subcortex)
 *  into the edge/outline clip depth so strokes behind it are occluded. `side` should match
 *  the surface's render side (BackSide for the back-wall opaque shell). */
export function makePlainDepthMaterial(side = THREE.DoubleSide) {
    return new THREE.ShaderMaterial({
        vertexShader: depthVert, fragmentShader: depthFrag, side,
        uniforms: sliceUniforms(),
    });
}

// ── Sulci on a very inflated surface ────────────────────────────────────────────────────────────
//
// A very inflated surface has no depth jumps left to find: every sulcus is opened out into a broad,
// shallow valley. Its cortex lines follow the sulci instead, one along each fundus, the deepest line
// of a sulcus (core/sulci.js). Sulcal depth s is a ridge there: across the sulcus s rises to its
// greatest value and falls again. The mark pass finds the ridge as a line detector finds a bright
// line in an image. From the rates of change of s along the screen's x and y it forms the 2×2 matrix
// of second derivatives, H. H's most negative eigenvalue, λ1, is how sharply s bends across the
// ridge, and its eigenvector e1 points across it. The slope along e1, D = ∇s·e1, falls through zero
// on the ridge, so the ridge crosses the line from a pixel to its neighbour along e1 wherever D is
// positive at one and negative at the other, at the point found by linear interpolation. Each pixel
// takes the crossings nearer to it than to that neighbour, as an edge detector thins its edges, so a
// ridge gets one mark per step along it and its marks join up. A mark is strong where the sulcus is
// deep (s) and sharp (−λ1), and weak where it is shallower or gentler, so the hysteresis and prune
// passes treat it as they treat a fold.
//
// Thresholds, in mm of depth and in 1/mm of bending, at the default uThreshold. "More / fewer
// cortex lines" scales them as it scales the fold thresholds.
const SULC_S_STRONG = 1.0, SULC_S_WEAK = 0.25, SULC_K_STRONG = 0.15, SULC_K_WEAK = 0.04;
const SULC_THRESHOLD = 0.018;   // the uThreshold the values above are for (style.outline.threshold's default)
// H comes from differences of the gradient SULC_STENCIL_MM either side of a pixel. The gradient is
// interpolated linearly across each triangle, so its rate of change is constant inside a triangle
// and jumps at the edges; differences a pixel apart would carry those jumps into e1, so the ridge
// would break where it crosses an edge and fray into tufts where triangles meet. A stencil about as
// wide as a triangle averages them out.
const SULC_STENCIL_MM = 1.5;
// How far past the middle of a step a pixel still takes a crossing, in steps (see SULC_MARK).
const SULC_OVERLAP = 0.1;
// A fundus line is one mark wide, so the prune pass keeps a fundus mark with this many strong marks
// within PRUNE_R px, fewer than a fold's PRUNE_MIN: a line with one mark missing keeps its marks.
const SULC_PRUNE_MIN = 5;
// And the seed pass keeps a strong fundus mark strong only with SULC_SEED_MIN strong marks within
// SULC_SEED_R px: a fundus line starts only from a stretch about 10 px long, so the knots where a
// ridge wavers (a pit, or where sulci meet) do not draw as dots.
const SULC_SEED_R = 5, SULC_SEED_MIN = 10;
// B and A of a pixel that carries no sulcal field (any surface other than a very inflated shell).
const SULC_NONE = 1e4;
// G of a very inflated shell's pixels outside its landmark sulci when only those are drawn (still
// above 0.5, so still covered), plus 0.1 for the right hemisphere (LANDMARK_FOLD).
const LANDMARK_OFF_G = 0.6;
// A of those pixels when the parcel they show is not known: no atlas, or a medial wall that has no
// border lines (makeCortexDepthMaterial).
const PARCEL_NONE = -1e4;

/** The cortex outline's depth material: depth and coverage as makePlainDepthMaterial writes them,
 *  plus, on a shell that carries a sulcal field (geometry attributes aSulc and aSulcGrad, set by the
 *  renderer from core/sulci.js), what the mark pass needs to find its fundi:
 *    G    = 1 + s/100, s the sulcal depth in mm clamped to [0, 49] (G > 0.5: still "covered")
 *    B, A = the rate of change of s across the screen in x and in y, per mm (dimensionless)
 *  Everywhere else B = A = SULC_NONE. The surface's slope converts the gradient along the surface
 *  into rates across the screen: one mm across the screen in x is a step of (1, 0, −n.x/n.z) along
 *  a surface with view-space normal n. Near the outline (n.z small) the field is left out.
 *
 *  By default (uSulcAll 0, style.outline.sulci 'landmarks') a shell with landmark labels
 *  (aLandmark; asset-loader.js, attachLandmarks) keeps the field only in its landmark sulci
 *  (aLandmark 1), so only their fundi are drawn. Their edge zone (aLandmark 0.5: the insula, and a
 *  rim about 3 mm wide around every landmark) has no field but keeps G = 1, so the folds at its
 *  edges are still drawn. Everywhere else (aLandmark 0) G is LANDMARK_OFF_G and up, still covered,
 *  and the mark pass draws no fold there (LANDMARK_FOLD). A shell without landmark labels keeps the
 *  field everywhere.
 *
 *  There A says which parcel the pixel shows, so the mark pass can find the parcel borders that a
 *  fold hides (LANDMARK_FOLD). The renderer gives such a shell aParcel (label × 16 + the parcel's
 *  colour code, or −1 where no border is drawn) and aSigned (the four signed fields its border lines
 *  are drawn from; parcellation.js). Their signs give the colour code of the parcel shown, and it
 *  changes exactly on a drawn border line. A vertex's own label, read flat across its triangle,
 *  changes only at triangle edges, so it names the parcel only where its code agrees:
 *    A = label × 16 + code    where the vertex's parcel has the code shown
 *    A = −1 − code            elsewhere (the code is known, the label is not)
 *    A = PARCEL_NONE          without an atlas, or on a medial wall drawn with no border */
export function makeCortexDepthMaterial() {
    const uSulc = { value: 0 }, uLandmarks = { value: 0 }, uLandmarkKey = { value: 0 }, uParcels = { value: 0 };
    const mat = new THREE.ShaderMaterial({
        vertexShader: `attribute float aSulc, aLandmark, aParcel; attribute vec3 aSulcGrad; attribute vec4 aSigned;
varying float vDepth, vSulc, vLandmark; varying vec3 vGrad, vNorm; varying vec4 vSigned;
flat varying float vParcel;
${SLICE_VERT_PARS}
void main(){
    vec4 p = modelViewMatrix*vec4(position,1.); vDepth = -p.z;
    vSulc = aSulc; vLandmark = aLandmark; vParcel = aParcel; vSigned = aSigned;
    vGrad = (modelViewMatrix*vec4(aSulcGrad,0.)).xyz; vNorm = normalMatrix*normal;
    ${SLICE_VERT_ASSIGN} gl_Position = projectionMatrix*p;
}`,
        fragmentShader: `uniform float uSulc, uLandmarks, uSulcAll, uLandmarkKey, uParcels;
varying float vDepth, vSulc, vLandmark; varying vec3 vGrad, vNorm; varying vec4 vSigned;
flat varying float vParcel;
${SLICE_FRAG_PARS}
void main(){
    if (gbSliceDiscard(vWorldPos)) discard;
    vec4 o = vec4(vDepth/500., 1., ${SULC_NONE.toFixed(1)}, ${SULC_NONE.toFixed(1)});
    vec3 n = normalize(vNorm);
    bool landmarksOnly = uSulc > 0.5 && uLandmarks > 0.5 && uSulcAll < 0.5;
    if (landmarksOnly && vLandmark < 0.25) {
        o.g = ${LANDMARK_OFF_G.toFixed(2)} + 0.1*uLandmarkKey;      // outside the landmarks: no lines of its own
        o.a = ${PARCEL_NONE.toFixed(1)};
        if (uParcels > 0.5 && vParcel > -0.5) {
            int code = (vSigned.x > 0.0 ? 1 : 0) + (vSigned.y > 0.0 ? 2 : 0)
                     + (vSigned.z > 0.0 ? 4 : 0) + (vSigned.w > 0.0 ? 8 : 0);
            int p = int(vParcel + 0.5);
            o.a = (p & 15) == code ? float(p) : -1.0 - float(code);
        }
    } else if (uSulc > 0.5 && (!landmarksOnly || vLandmark > 0.75) && gl_FrontFacing && n.z > 0.2) {
        o.g = 1.0 + 0.01*clamp(vSulc, 0.0, 49.0);
        o.ba = vGrad.xy - vGrad.z*n.xy/n.z;
    }
    gl_FragColor = o;
}`,
        side: THREE.DoubleSide,
        // uSulcAll: 1 draws every sulcus (style.outline.sulci 'all'; set per frame by the engine).
        uniforms: { uSulc, uLandmarks, uLandmarkKey, uParcels, uSulcAll: { value: 0 }, ...sliceUniforms() },
    });
    // One material draws every cortex shell (it is the scene override), so whether this one carries
    // a field, landmarks and parcels is set per draw: uniforms, as makeThresholdDepthMaterial does
    // (see there).
    mat.onBeforeRender = (_r, _scene, _cam, geometry) => {
        const at = geometry.attributes;
        const on = at.aSulcGrad ? 1 : 0, lm = at.aLandmark ? 1 : 0, parc = at.aParcel && at.aSigned ? 1 : 0;
        const key = geometry.userData.landmarkKey ?? 0;
        if (uSulc.value !== on || uLandmarks.value !== lm || uLandmarkKey.value !== key || uParcels.value !== parc) {
            uSulc.value = on; uLandmarks.value = lm; uLandmarkKey.value = key; uParcels.value = parc;
            mat.uniformsNeedUpdate = true;
        }
    };
    return mat;
}

/** Depth material for the subcortex outline. Besides depth and coverage it writes a REGION KEY in
 *  alpha: the drawn mesh's `userData.regionId` (1, 2, ...), plus 0.5 on a back face (the inside of
 *  a structure seen through a cut). The region outline strokes wherever that key changes: each
 *  structure's contour and the border between two structures, never the small depth steps inside
 *  one structure. One material draws every mesh on the layer, so the id is set per draw.
 *  A mesh with `userData.regionCover` 0 is drawn as background: it writes depth, so it hides what
 *  lies behind it, but no coverage, so it gets no line of its own. The highlight outline uses this
 *  to stroke only the highlighted structures, cut off where another structure is in front. */
export function makeRegionDepthMaterial(side = THREE.DoubleSide) {
    const uRegion = { value: 1 }, uCover = { value: 1 };
    const mat = new THREE.ShaderMaterial({
        vertexShader: depthVert,
        fragmentShader: `uniform float uRegion, uCover; varying float vDepth;
${SLICE_FRAG_PARS}
void main(){ if (gbSliceDiscard(vWorldPos)) discard; gl_FragColor = vec4(vDepth/500., uCover, 0., uRegion + (gl_FrontFacing ? 0.0 : 0.5)); }`,
        side,
        uniforms: { uRegion, uCover, ...sliceUniforms() },
    });
    mat.onBeforeRender = (_r, _scene, _cam, _geometry, object) => {
        const id = object.userData.regionId ?? 1, cover = object.userData.regionCover ?? 1;
        if (uRegion.value !== id || uCover.value !== cover) {
            uRegion.value = id; uCover.value = cover; mat.uniformsNeedUpdate = true;
        }
    };
    return mat;
}

/** Negative depth marks geometry that must always occlude a nearer line. */
export function makeHardOccluderDepthMaterial(side = THREE.DoubleSide) {
    return new THREE.ShaderMaterial({
        vertexShader: depthVert,
        fragmentShader: `varying float vDepth;
${SLICE_FRAG_PARS}
void main(){ if (gbSliceDiscard(vWorldPos)) discard; gl_FragColor = vec4(-vDepth/500.,1.,0.,1.); }`,
        side,
        uniforms: sliceUniforms(),
    });
}

const outlineFrag = `
uniform sampler2D tDepth; uniform vec2 uPanelPx; uniform float uLineWidth, uThreshold, uOpacity; uniform vec3 uColor;
uniform float uVeilApply, uNearZ, uFarZ, uVeilStrength, uVeilK; uniform vec3 uVeilColor;
uniform sampler2D uClipDepth; uniform float uClipApply, uOverVoxelAlpha, uVoxelTol, uBgMode;
varying vec2 vUv;
void main(){
    // Taps half the line width away, in panel pixels: a pixel nearer than that to a depth step
    // has the step between its taps, so the stroke is uLineWidth px thick in every direction.
    vec2 texel = 1.0/uPanelPx; float w = 0.5*uLineWidth;
    vec2 t0 = vec2(texel.x*w,0.), t1 = vec2(0.,texel.y*w);
    vec4 C = texture2D(tDepth, vUv);
    vec4 L = texture2D(tDepth, vUv-t0), R = texture2D(tDepth, vUv+t0);
    vec4 U = texture2D(tDepth, vUv+t1), D = texture2D(tDepth, vUv-t1);
    float c = C.r, l = L.r, r = R.r, u = U.r, d = D.r;
    float edge = abs(l-r)+abs(u-d), edge2 = abs(c-l)+abs(c-r)+abs(c-u)+abs(c-d);
    // Near-BINARY strength: any depth step that clears the threshold draws at full opacity and full
    // width; anything below doesn't draw at all. The narrow ramps (just wide enough for edge AA) stop
    // weak/grazing folds rendering as faded half-strength smudges, so every line is uniformly visible.
    float aa1 = max(fwidth(edge) * 0.75, uThreshold * 0.01);
    float aa2 = max(fwidth(edge2) * 0.75, uThreshold * 0.01);
    float s = max(smoothstep(uThreshold-aa1,uThreshold+aa1,edge), smoothstep(uThreshold-aa2,uThreshold+aa2,edge2));
    // Silhouette vs interior fold. G is the coverage flag (1 = geometry, 0 = empty background), so a
    // tap touching the background means this discontinuity IS the outer contour. uBgMode:
    //   0 = draw both (the historical single-pass behaviour, and the default)
    //   1 = interior folds only  — the separate silhouette pass owns the outer contour
    //   2 = silhouette only      — that separate pass
    if (uBgMode > 0.5) {
        float minCov = min(min(min(C.g,L.g),min(R.g,U.g)),D.g);
        bool touchesBg = minCov < 0.5;
        if (uBgMode < 1.5) { if (touchesBg) s = 0.0; }
        else if (!touchesBg) s = 0.0;
    }
    // Depth-correct vs voxels: where a voxel is genuinely in front of the nearest surface
    // sample, the line passes UNDER the voxel. uOverVoxelAlpha scales the stroke there:
    // 0 = fully occluded (the voxel hides the line), 1 = drawn at full strength on top,
    // and values in between draw a semi-transparent stroke that blends with the voxel colour
    // (so the buried line reads as a muted/greyed version of the blob it crosses). A voxel
    // behind the surface (a blob seen through the glass cortex) leaves the line alone: the line
    // lies on the surface in front of it. "In front" means nearer by more than uVoxelTol
    // (LINE_DEPTH_TOL, or CORTEX_LINE_VOXEL_TOL for the cortex lines). Negative depth is a HARD
    // anatomical/MRI occluder, which hides a line behind it completely.
    if (uClipApply > 0.5 && s > 0.0) {
        float surfNear = min(min(min(c,l),min(r,u)),d);   // closest surface sample (depth/500)
        vec4 clipSample = texture2D(uClipDepth, vUv);
        float vd = abs(clipSample.r);
        bool hard = clipSample.r < 0.0;
        if (clipSample.g > 0.5 && vd < 0.999 && vd < surfNear - (hard ? ${LINE_DEPTH_TOL} : uVoxelTol))
            s *= hard ? 0.0 : uOverVoxelAlpha;
    }
    vec3 col = uColor;
    // Voxel edges fade with the same depth veil as the voxels (scales with the
    // veil sliders). c*500 reconstructs the view-space depth stored by the pass.
    if (uVeilApply > 0.5) {
        float zf = clamp((c*500.0 - uNearZ)/max(uFarZ-uNearZ,1e-3), 0.0, 1.0);
        float vl = log(1.0+uVeilK*zf)/log(1.0+uVeilK);
        col = mix(uColor, uVeilColor, vl*uVeilStrength);
    }
    gl_FragColor = vec4(col, s*uOpacity);
}`;

// ── Tapered fold lines (the cortex, style.outline.stroke 'tapered', the default) ────────────────
//
// The four-tap test above, run on the cortex's depth: a pixel is inked where the depth changes by
// more than uThreshold between taps half a line width either side of it. The ink is therefore as
// wide as the stretch over which the taps straddle enough of a depth change. A deep fold, where a
// gyrus hides the sulcus behind it by many millimetres, clears the threshold wherever a tap reaches
// across the step and gets the full line width. A shallow fold clears it only close to the step,
// or only where the surface also slopes steeply beside it, and gets a thinner line. Along a sulcus
// the step shrinks towards the end, so the line thins to a point there. A lower threshold lets
// shallower folds in and thickens the lines already drawn; a higher one thins them out from their
// ends. The round strokes below give every fold the same width and strength instead, and need a
// second rule for which folds to draw.
//
// A fold inside a blank patch of an overlay sheet (no data, the medial wall) is not drawn, as in
// FOLD_BLANK: every tap must show the blank sheet on this surface.
const taperFrag = outlineFrag.replace('uniform sampler2D uClipDepth;', 'uniform sampler2D uClipDepth; uniform float uBlankApply;')
    .replace('    vec3 col = uColor;', `    if (uBlankApply > 0.5 && s > 0.0) {
        bool blank = true;
        vec4 q = texture2D(uClipDepth, vUv);     if (C.g < 0.5 || q.g < 0.5 || q.b < 1.5 || abs(q.r - c) > 0.002) blank = false;
        q = texture2D(uClipDepth, vUv - t0);     if (L.g < 0.5 || q.g < 0.5 || q.b < 1.5 || abs(q.r - l) > 0.002) blank = false;
        q = texture2D(uClipDepth, vUv + t0);     if (R.g < 0.5 || q.g < 0.5 || q.b < 1.5 || abs(q.r - r) > 0.002) blank = false;
        q = texture2D(uClipDepth, vUv + t1);     if (U.g < 0.5 || q.g < 0.5 || q.b < 1.5 || abs(q.r - u) > 0.002) blank = false;
        q = texture2D(uClipDepth, vUv - t1);     if (D.g < 0.5 || q.g < 0.5 || q.b < 1.5 || abs(q.r - d) > 0.002) blank = false;
        if (blank) s = 0.0;
    }
    vec3 col = uColor;`);

// ── Stroked outlines: the cortex lines (folds) and the subcortex lines (region borders) ──────────
//
// Screen-space passes per panel. The MARK pass (marksFrag) finds the boundary points beside each
// pixel from its 5×5 neighbourhood in the depth target, once, and stores them in a marks target laid
// out like the canvas. For folds, seed and hysteresis passes then join up faint folds (below). The
// PRUNE pass (pruneFrag) drops fragments only a few pixels long. The STROKE pass (strokeFrag) then
// draws every pixel nearer than half the line width to a marked point, with an anti-aliased edge: a
// round brush run along every boundary. So a line has the full width and strength along its whole
// length, round ends, and is the same at every angle; and as each boundary point is decided once,
// for every pixel it can reach, a line cannot break up into hatching or stars the way a test
// repeated from each pixel's own point of view could.
//
// A FOLD (cortex) is a depth jump between neighbouring pixels of more than FOLD_JUMP × uThreshold:
// where a gyrus hides the sulcus behind it. The far side of the jump is marked, at the point half way
// to the nearer neighbour(s), so the stroke is centred on the jump, and a sulcus a pixel wide (nearer
// neighbours on both sides) is one line along its middle. A REGION BORDER (subcortex) is a change of
// region key (makeRegionDepthMaterial): each structure's contour and the border between two
// structures, never the small depth steps inside one structure (the bumps of meshes built from 1 mm
// voxels). The SILHOUETTE is where coverage changes, marked on the covered side.
//
// A faint fold's jump wavers about the threshold along its length, which would draw it as a row of
// dashes. So folds have two thresholds, as an edge detector's hysteresis does: a jump of more than
// FOLD_JUMP starts a line, and a weaker one, down to FOLD_JUMP_WEAK, only continues one. The mark
// pass marks both, flagging the weak marks. A jump that clears FOLD_JUMP but does not stand out from
// the depth steps beside it (FOLD_CREASE) is marked weak too: a steep, smooth slope seen nearly edge-on
// clears the threshold in pixel after pixel, and starting lines there drew it as hatching. A SEED
// pass (seedFrag) makes a strong mark weak unless it belongs to a strong stretch at least 2 R + 1 px
// long, R = seedReach(line width), so a short fragment cannot start a line that the round brush would
// draw as a blot. HYSTERESIS passes (hystFrag) then make a weak mark strong when it continues a strong
// one within HYST_R px, each pass carrying a line HYST_R px further along its weak stretch, and the
// prune pass drops the weak marks left over. A line thus runs on through a weak stretch for up to
// twice the line width (hysteresisSteps), closing gaps up to twice that long; it never starts in one.
//
// A lone pixel unlike all of its neighbours (a sliver of the surface behind, seen through a gap
// narrower than a pixel, or a tip poking through) is a speck, not a boundary: it is read as its
// neighbours before marking, or it would draw as a round blot the size of the line.
//
// uBgMode: 0 = silhouette and interior lines, 1 = interior lines only (none within reach of the
// background: a separate silhouette pass owns it), 2 = silhouette only, 3 = the hidden parcel edges
// only (LANDMARK_FOLD), which the renderer draws in the parcel border lines' style.

// Fraction of uThreshold (the depth change the four-tap test looked for across a line width) that
// makes a jump between neighbouring pixels a fold, and the smaller fraction that continues one.
const FOLD_JUMP = 0.25, FOLD_JUMP_WEAK = 0.125;
// A jump starts a line only when it is more than FOLD_CREASE times the larger of the depth steps
// just before and after it across the fold (see FOLD_THIN).
const FOLD_CREASE = 2;
// Widest reach of the stroke pass, in device px: strokes up to 2 × (this − 1.25) px thick.
const MAX_STROKE_REACH = 24;
// The marks target in MARK_TILE px tiles (tilesFrag): a tile is 1 where any of its pixels holds a mark.
// A stroke's reach (up to 2 MAX_STROKE_REACH + 1 px across) spans at most MAX_TILE_SPAN tiles.
const MARK_TILE = 8, MAX_TILE_SPAN = Math.floor(2 * MAX_STROKE_REACH / MARK_TILE) + 2;
const tileCount = (px) => Math.max(1, Math.ceil(px / MARK_TILE));
// Hysteresis: each pass carries a fold HYST_R px further along a weak stretch.
const HYST_R = 2, MAX_HYST_STEPS = 16;
// The prune pass keeps a mark with at least PRUNE_MIN marks of its kind within PRUNE_R px.
const PRUNE_R = 3, PRUNE_MIN = 7;
// The seed pass's reach R in device px: a fold starts only from at least 2 R + 1 strong marks within
// R px, a stretch about 5 px longer than the line is wide. Up to a 2 px line this is the prune
// pass's own rule (R = PRUNE_R); SEED_R_MAX bounds the search for very thick lines.
const SEED_R_MAX = 8;
function seedReach(lineWidth) {
    return Math.min(SEED_R_MAX, Math.max(PRUNE_R, Math.ceil(0.5 * lineWidth) + 2));
}
/** How many hysteresis passes a fold `lineWidth` device px thick gets: enough to carry it twice
 *  its width along a weak stretch. */
function hysteresisSteps(lineWidth) {
    return Math.min(MAX_HYST_STEPS, Math.max(1, Math.ceil(2 * lineWidth / HYST_R)));
}

// The texel under a point, read a fraction of a texel past it. A panel pixel can fall exactly on a
// texel corner (a panel half the canvas wide has two texels per pixel), where the nearest texel is
// down to rounding, so two pixels reading the same point could get different texels; the nudge
// makes it one.
const AT = `
vec4 at(vec2 off) {
    vec2 T = vec2(textureSize(tDepth, 0));
    return texelFetch(tDepth, ivec2(clamp(floor((vUv + off) * T + 0.25), vec2(0.0), T - 1.0)), 0);
}`;

// A mark is a point within half a pixel of a pixel's centre, kept as its offset from that centre in
// two 8-bit channels; 0 = no mark. A border mark (RG) also carries its strength: its x is kept to
// 1/126 px, as codes 1..127 when weak and 128..254 when strong. A fundus mark (SULC_MARK) is a
// border mark with A = 1 and B = 0, where no silhouette mark can be; a hidden parcel edge
// (LANDMARK_FOLD) is one with A = 0.5 and B = 0. The passes after the mark pass join and prune the
// hidden edges among themselves, and only the uBgMode 3 strokes draw them.
const MARK_CODE = `
vec2 encMark(vec2 o) { return (floor((o + 0.5) * 253.0 + 0.5) + 1.0) / 255.0; }
vec2 decMark(vec2 c) { return (floor(c * 255.0 + 0.5) - 1.0) / 253.0 - 0.5; }
vec2 encBorder(vec2 o, bool strong) {
    return vec2((floor((o.x + 0.5) * 126.0 + 0.5) + (strong ? 128.0 : 1.0)) / 255.0, encMark(o).y);
}
bool strongBorder(float r) { return r * 255.0 > 127.5; }
vec2 decBorder(vec2 c) {
    float x = floor(c.x * 255.0 + 0.5);
    return vec2((x - (x > 127.5 ? 128.0 : 1.0)) / 126.0 - 0.5, decMark(c).y);
}
bool fundusMark(vec4 m) { return m.b == 0.0 && m.a > 0.75; }
bool edgeMark(vec4 m) { return m.b == 0.0 && m.a > 0.25 && m.a < 0.75; }`;

// Speck tests for marksFrag: x is the value (depth or key) of covered pixel k of the 5×5 window v/c.
const FOLD_SPECK = `
            int n = 0, nNear = 0, nFar = 0; float sum = 0.0;
            for (int jj = -1; jj <= 1; jj++) for (int ii = -1; ii <= 1; ii++) {
                int kk = k + jj*5 + ii;
                if ((ii == 0 && jj == 0) || !c[kk]) continue;
                n++; sum += v[kk];
                if (v[kk] < x - jump) nNear++; else if (v[kk] > x + jump) nFar++;
            }
            if (n >= 3 && (nNear == n || nFar == n)) x = sum / float(n);   // the mean of its neighbours`;
const REGION_SPECK = `
            int n = 0, same = 0;
            for (int jj = -1; jj <= 1; jj++) for (int ii = -1; ii <= 1; ii++) {
                int kk = k + jj*5 + ii;
                if ((ii == 0 && jj == 0) || !c[kk]) continue;
                n++; if (v[kk] == x) same++;
            }
            if (n >= 3 && same == 0) {           // the commonest key among its neighbours
                int best = 0;
                for (int jj = -1; jj <= 1; jj++) for (int ii = -1; ii <= 1; ii++) {
                    int kk = k + jj*5 + ii;
                    if ((ii == 0 && jj == 0) || !c[kk]) continue;
                    int cnt = 0;
                    for (int j2 = -1; j2 <= 1; j2++) for (int i2 = -1; i2 <= 1; i2++) {
                        int k2 = k + j2*5 + i2;
                        if (!(i2 == 0 && j2 == 0) && c[k2] && v[k2] == v[kk]) cnt++;
                    }
                    if (cnt > best) { best = cnt; x = v[kk]; }
                }
            }`;

// Where a fold's depth change is spread over two or three pixels (a steep slope, or a jump split
// between pixels), each of them is a jump and the line would bulge there. Only the biggest jump across
// the fold is kept, as an edge detector thins its edges: `o` points from the centre (5×5 index 12,
// centre-3×3 index 4) towards its nearer neighbours, rounded to one of the 8 directions, d; the mark
// stays unless the jump to the next pixel that way (d) or the jump to the centre from the next pixel
// the other way (-d) is bigger. Ties keep the jump nearest the near side, so one mark is left.
// `crease` says whether the jump J stands out from those two steps, Jn and Jf: J > FOLD_CREASE ×
// max(Jn, Jf, 0). Where one surface hides another the depth leaps at one pixel, so J dwarfs the steps
// beside it; on a steep, smooth slope the steps are all alike, and the mark may only continue a line.
const FOLD_THIN = `
bool thinnest(vec2 o, float v[25], bool c[25], float e[9], float jump, out bool crease) {
    crease = true;
    if (length(o) < 0.1) return true;    // nearer on opposite sides: a sulcus a pixel wide
    float a = floor(atan(o.y, o.x) / 0.78539816 + 0.5) * 0.78539816;
    ivec2 d = ivec2(round(cos(a)), round(sin(a)));
    float eN = e[(1 + d.y)*3 + 1 + d.x], eF = e[(1 - d.y)*3 + 1 - d.x];
    float J = e[4] - eN;
    if (J <= jump) return true;
    int kN = (2 + d.y)*5 + 2 + d.x, kNN = (2 + 2*d.y)*5 + 2 + 2*d.x, kF = (2 - d.y)*5 + 2 - d.x;
    float Jn = (c[kN] && c[kNN]) ? eN - v[kNN] : 0.0;
    float Jf = c[kF] ? eF - e[4] : 0.0;
    crease = J > ${FOLD_CREASE.toFixed(1)} * max(max(Jn, Jf), 0.0);
    return !(Jn >= J || Jf > J);
}`;

// Largest depth gap (view depth / 500, so 1 mm) between the cortex and a blank sheet pixel that
// still counts as the same surface. The sheet is drawn on the cortex's own vertices, so the two agree
// to rounding where the sheet is what is seen; a sheet seen through a hole is centimetres behind.
const BLANK_DEPTH_TOL = 0.002;

// A BLANK sheet pixel (see makeThresholdDepthMaterial) is a flat grey patch that is not cortex: no
// data, the masked medial wall, or the atlas's medial wall left in the base colour. A fold whose
// centre 3×3 is all blank lies inside such a patch: it is the wall's own relief, which would read as
// stray scribbles on the grey (or, to the eye, as lateral folds showing through the wall), so it gets
// no mark. A fold with any pixel of cortex beside it (the wall's edge) keeps its mark, so a line
// along the edge keeps its full width. uBlankApply is set while the clip target holds the sheets.
const FOLD_BLANK = `
uniform sampler2D uClipDepth; uniform float uBlankApply;
bool onBlank(float v[25], bool c[25], vec2 px) {
    if (uBlankApply < 0.5) return false;
    vec2 T = vec2(textureSize(uClipDepth, 0));
    for (int j = 1; j <= 3; j++) for (int i = 1; i <= 3; i++) {
        int k = j*5 + i;
        if (!c[k]) return false;
        vec2 uv = vUv + vec2(float(i - 2), float(j - 2)) * px;
        vec4 q = texelFetch(uClipDepth, ivec2(clamp(floor(uv * T + 0.25), vec2(0.0), T - 1.0)), 0);
        if (q.g < 0.5 || q.b < 1.5 || abs(q.r - v[k]) > ${BLANK_DEPTH_TOL.toFixed(4)}) return false;
    }
    return true;
}`;

// Fundus marks for marksFrag (fold kind; see "Sulci on a very inflated surface"). Reads the centre
// 3×3 of the depth target; on a fundus, sets `off` (the ridge point, in px from the centre) and
// `strong`. uMmPerPx is the panel's scale; uThreshold scales the thresholds.
const SULC_MARK = `
uniform float uMmPerPx;
bool sulcTap(vec2 o, out vec4 q) {
    q = at(o);
    return q.g > 0.5 && abs(q.b) < ${(SULC_NONE / 2).toFixed(1)};    // covered, and the field is here
}
bool fundus(vec2 px, out vec2 off, out bool strong) {
    // The field here and SULC_STENCIL_MM either side, across and up (but at least a pixel).
    float st = max(1.0, ${SULC_STENCIL_MM.toFixed(2)} / uMmPerPx);
    vec4 c, l, r, d, u;
    if (!sulcTap(vec2(0.0), c) || !sulcTap(vec2(-st, 0.0) * px, l) || !sulcTap(vec2(st, 0.0) * px, r)
        || !sulcTap(vec2(0.0, -st) * px, d) || !sulcTap(vec2(0.0, st) * px, u)) return false;
    float k = uThreshold / ${SULC_THRESHOLD.toFixed(4)};
    float s = (c.g - 1.0) * 100.0;
    if (s < ${SULC_S_WEAK.toFixed(2)} * k) return false;
    // Second derivatives by central differences, per mm.
    float w = 2.0 * st * uMmPerPx;
    float hxx = (r.b - l.b) / w, hyy = (u.a - d.a) / w, hxy = 0.5 * ((u.b - d.b) + (r.a - l.a)) / w;
    float m = 0.5 * (hxx + hyy), q = sqrt(0.25 * (hxx - hyy) * (hxx - hyy) + hxy * hxy);
    float l1 = m - q, l2 = m + q;
    // A ridge bends sharply across and little along: not too flat, and not a pit (a sulcal pit,
    // where s peaks in every direction, has no direction to draw a line in).
    if (-l1 < ${SULC_K_WEAK.toFixed(2)} * k || (l2 < 0.0 && l1 > 3.0 * l2)) return false;
    vec2 e = abs(hxy) > 1e-6 ? normalize(vec2(l1 - hyy, hxy)) : (hxx < hyy ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    // The neighbour across the ridge: e rounded to one of the 8 directions.
    float a = floor(atan(e.y, e.x) / 0.78539816 + 0.5) * 0.78539816;
    vec2 n = vec2(round(cos(a)), round(sin(a)));
    vec4 fw, bw;
    if (!sulcTap(n * px, fw) || !sulcTap(-n * px, bw)) return false;
    // The slope along e here, one step on and one step back. Going on, D falls through zero where
    // the ridge is crossed; t is how far along the step it is crossed. This pixel takes the
    // crossings in its half of each step, and SULC_OVERLAP beyond: the pixels either side of a
    // crossing near the middle may each judge it the other's (their e differ a little), so both
    // mark it there, at the edge between them, and the line has no hole.
    float D = dot(c.ba, e), Df = dot(fw.ba, e), Db = dot(bw.ba, e);
    if (D > 0.0 && Df <= 0.0) {
        float t = D / (D - Df);
        if (t > 0.5 + ${SULC_OVERLAP.toFixed(2)}) return false;   // the next pixel's
        off = min(t, 0.5) * n;
    } else if (Db > 0.0 && D <= 0.0) {
        float t = Db / (Db - D);
        if (t < 0.5 - ${SULC_OVERLAP.toFixed(2)}) return false;   // the pixel behind's
        off = -min(1.0 - t, 0.5) * n;
    } else return false;
    strong = s > ${SULC_S_STRONG.toFixed(2)} * k && -l1 > ${SULC_K_STRONG.toFixed(2)} * k;
    return true;
}`;

// Folds outside the landmarks (makeCortexDepthMaterial: G below 0.9 on a very inflated shell when
// only the landmarks are drawn). A fold mark sits on the hidden side of its depth step. Where that
// side lies in a landmark or its edge zone (the insula under the temporal lobe), the mark stays (1).
// Elsewhere the step is the rim of one of the shallow valleys left on the surface and gets no fold
// mark (0), unless the surface in front of it lies in another G band: another hemisphere, or a
// landmark (1). Where the surface in front shows another parcel than the hidden side (A; see
// makeCortexDepthMaterial), the border between them lies in the part of the valley the fold hides,
// so the colours meet along the step with no border line: the step is marked as a hidden parcel
// edge (2), drawn in the border lines' style. Two parcels differ when their colour codes do (the
// code changes exactly on a drawn border, so the edge meets the border lines either side), or when
// both labels are known and differ (two parcels that do not touch can share a code).
const LANDMARK_FOLD = `
bool otherParcel(float p, float q) {
    if (p < -16.5 || q < -16.5) return false;          // PARCEL_NONE
    float cp = p > -0.5 ? mod(p, 16.0) : -1.0 - p, cq = q > -0.5 ? mod(q, 16.0) : -1.0 - q;
    return abs(cp - cq) > 0.5 || (p > -0.5 && q > -0.5 && abs(p - q) > 0.5);
}
int landmarkFold(vec2 px, float e[9], bool c[25], float jump) {
    vec4 t0 = at(vec2(0.0));
    if (t0.g > 0.9) return 1;
    bool edge = false;
    for (int j = 1; j <= 3; j++) for (int i = 1; i <= 3; i++) {
        if ((i == 2 && j == 2) || !c[j*5 + i] || e[4] - e[(j - 1)*3 + i - 1] <= jump) continue;
        vec4 t = at(vec2(float(i - 2), float(j - 2)) * px);
        if (abs(t.g - t0.g) > 0.05) return 1;
        if (otherParcel(t0.a, t.a)) edge = true;
    }
    return edge ? 2 : 0;
}`;

/** The mark pass for `kind` 'fold' (depth jumps, the cortex) or 'region' (key changes, the subcortex).
 *  Writes RG = the boundary mark, BA = the silhouette mark (see MARK_CODE). A fold mark is strong
 *  when one of its jumps clears FOLD_JUMP; a region mark is always strong. A fold inside a blank
 *  sheet patch gets no mark (FOLD_BLANK). */
function marksFrag(kind) {
    const fold = kind === 'fold';
    return `
uniform sampler2D tDepth; uniform vec2 uPanelPx; uniform float uThreshold;
varying vec2 vUv;
${AT}
${MARK_CODE}
${fold ? FOLD_THIN + FOLD_BLANK + SULC_MARK + LANDMARK_FOLD : ''}
void main(){
    // Only a pixel on the surface gets a mark (everything below is under c[12]): skip the rest.
    if (at(vec2(0.0)).g <= 0.5) { gl_FragColor = vec4(0.0); return; }
    vec2 px = 1.0/uPanelPx;              // one panel pixel, across and up
    float v[25]; bool c[25];             // the 5×5 neighbourhood: ${fold ? 'depth' : 'region key'} and coverage
    for (int j = 0; j < 5; j++) for (int i = 0; i < 5; i++) {
        vec4 t = at(vec2(float(i - 2), float(j - 2)) * px);
        v[j*5 + i] = t.${fold ? 'r' : 'a'}; c[j*5 + i] = t.g > 0.5;
    }
    // The weak threshold: specks, marks and thinning all work down to it.
    float jump = ${FOLD_JUMP_WEAK.toFixed(3)} * uThreshold, strong = ${FOLD_JUMP.toFixed(3)} * uThreshold;
    float e[9];                          // the centre 3×3, each speck read as its neighbours
    for (int j = 1; j <= 3; j++) for (int i = 1; i <= 3; i++) {
        int k = j*5 + i; float x = v[k];
        if (c[k]) {${fold ? FOLD_SPECK : REGION_SPECK}
        }
        e[(j - 1)*3 + i - 1] = x;
    }
    vec4 o = vec4(0.0);
    if (c[12]) {
        vec2 b = vec2(0.0), s = vec2(0.0); float nb = 0.0, ns = 0.0, big = 0.0;
        for (int j = 1; j <= 3; j++) for (int i = 1; i <= 3; i++) {
            if (i == 2 && j == 2) continue;
            vec2 halfway = 0.5 * vec2(float(i - 2), float(j - 2));
            float n = e[(j - 1)*3 + i - 1];
            if (!c[j*5 + i]) { s += halfway; ns += 1.0; }
            else if (${fold ? 'e[4] - n > jump' : 'n != e[4]'}) {
                b += halfway; nb += 1.0; big = max(big, e[4] - n);
            }
        }
        ${fold ? `bool crease = true;     // set by thinnest: whether this jump may start a line
        if (nb > 0.0 && thinnest(b / nb, v, c, e, jump, crease) && !onBlank(v, c, px)) {
            // A hidden parcel edge (2) is flagged in A with B = 0, so it cannot share a pixel with
            // a silhouette mark; the silhouette is drawn there anyway.
            int kind = landmarkFold(px, e, c, jump);
            if (kind == 1 || (kind == 2 && ns == 0.0)) {
                o.rg = encBorder(b / nb, big > strong && crease);
                if (kind == 2) o.a = 0.5;
            }
        }` : `if (nb > 0.0) o.rg = encBorder(b / nb, true);`}${fold ? `
        // A fundus where no fold was marked (a very inflated shell; see SULC_MARK).
        vec2 fo; bool fs;
        if (nb == 0.0 && ns == 0.0 && fundus(px, fo, fs) && !onBlank(v, c, px)) {
            o.rg = encBorder(fo, fs); o.a = 1.0;
        }` : ''}
        if (ns > 0.0) o.ba = encMark(s / ns);
    }
    gl_FragColor = o;
}`;
}

// The stroke pass. The depth test is outlineFrag's (see there): a stroke under a nearer voxel is
// hidden or scaled by uOverVoxelAlpha, one under a hard occluder is hidden, and one in front of a
// voxel (a cortex line over a blob seen through the glass) is drawn in full.
const strokeFrag = `
uniform sampler2D tDepth, tMarks, tTiles; uniform vec2 uPanelPx; uniform vec4 uPanelRect;
uniform float uLineWidth, uOpacity; uniform vec3 uColor;
uniform sampler2D uClipDepth; uniform float uClipApply, uOverVoxelAlpha, uVoxelTol, uBgMode;
varying vec2 vUv;
${AT}
${MARK_CODE}
void main(){
    bool edges = uBgMode > 2.5;          // the hidden parcel edges, which no other mode draws
    float h = 0.5*uLineWidth;            // half the stroke
    float reach = h + 1.25;              // a mark (within half a pixel of its pixel) touches us from here
    int R = int(min(ceil(reach), ${MAX_STROKE_REACH}.0));
    ivec2 P = ivec2(floor(gl_FragCoord.xy));
    ivec2 lo = ivec2(uPanelRect.xy), hi = ivec2(uPanelRect.xy + uPanelRect.zw) - 1;
    // Most pixels are far from every line. Where no tile within reach holds a mark (tilesFrag), the
    // search below would find none and the stroke would be 0, so it is skipped with that result.
    ivec2 t0 = max(P - R, lo) / ${MARK_TILE}, t1 = min(P + R, hi) / ${MARK_TILE};
    bool near = false;
    for (int j = 0; j < ${MAX_TILE_SPAN}; j++) {
        if (t0.y + j > t1.y) break;
        for (int i = 0; i < ${MAX_TILE_SPAN}; i++) {
            if (t0.x + i > t1.x) break;
            if (texelFetch(tTiles, t0 + ivec2(i, j), 0).r > 0.0) near = true;
        }
    }
    if (!near) { gl_FragColor = vec4(uColor, 0.0); return; }
    float dB2 = 1e8, dS2 = 1e8;          // squared distance to the nearest border / silhouette mark
    for (int y = 0; y <= ${2 * MAX_STROKE_REACH}; y++) {
        int dy = y - R;
        if (dy > R) break;
        int qy = P.y + dy;
        if (qy < lo.y || qy > hi.y) continue;          // outside this panel: another panel's marks
        for (int x = 0; x <= ${2 * MAX_STROKE_REACH}; x++) {
            int dx = x - R;
            if (dx > R) break;
            int qx = P.x + dx;
            vec2 q = vec2(float(dx), float(dy));
            if (qx < lo.x || qx > hi.x || dot(q, q) > reach*reach) continue;
            vec4 m = texelFetch(tMarks, ivec2(qx, qy), 0);
            if (m.r > 0.0 && edgeMark(m) == edges) { vec2 t = q + decBorder(m.rg); dB2 = min(dB2, dot(t, t)); }
            if (m.b > 0.0) { vec2 t = q + decMark(m.ba); dS2 = min(dS2, dot(t, t)); }
        }
    }
    float dB = sqrt(dB2), dS = sqrt(dS2);
    vec4 C = at(vec2(0.0));
    float d = edges ? dB : (uBgMode > 1.5 ? dS : (uBgMode > 0.5 ? dB : min(dB, dS)));
    float s = clamp(h + 0.5 - d, 0.0, 1.0);
    if (uBgMode > 0.5 && uBgMode < 1.5 && (C.g < 0.5 || dS <= h)) s = 0.0;
    if (edges && C.g < 0.5) s = 0.0;
    if (uClipApply > 0.5 && s > 0.0) {
        // The nearest surface around the stroke: this pixel and taps half a line width away.
        vec2 px = 1.0/uPanelPx;
        vec4 tap[5];
        tap[0] = C; tap[1] = at(vec2(h, 0.0)*px); tap[2] = at(vec2(-h, 0.0)*px);
        tap[3] = at(vec2(0.0, h)*px); tap[4] = at(vec2(0.0, -h)*px);
        float near = 1.0;
        for (int i = 0; i < 5; i++) if (tap[i].g > 0.5) near = min(near, tap[i].r);
        vec4 clipSample = texture2D(uClipDepth, vUv);
        float vd = abs(clipSample.r);
        bool hard = clipSample.r < 0.0;
        if (clipSample.g > 0.5 && vd < 0.999 && vd < near - (hard ? ${LINE_DEPTH_TOL} : uVoxelTol))
            s *= hard ? 0.0 : uOverVoxelAlpha;
    }
    gl_FragColor = vec4(uColor, s*uOpacity);
}`;

// The seed pass, after the mark pass (folds only; see "Stroked outlines"): a strong border mark with
// fewer than 2 R + 1 strong marks within R px becomes weak, R = uSeedR = seedReach(line width), so a
// thicker line needs a longer strong stretch to start. A fundus mark needs SULC_SEED_MIN strong marks
// within SULC_SEED_R px. Hidden parcel edges (MARK_CODE) count only one another, and the other marks
// only one another.
const seedFrag = `
uniform sampler2D tMarks; uniform vec4 uPanelRect; uniform int uSeedR;
${MARK_CODE}
void main(){
    ivec2 P = ivec2(floor(gl_FragCoord.xy));
    vec4 m = texelFetch(tMarks, P, 0);
    if (strongBorder(m.r)) {
        ivec2 lo = ivec2(uPanelRect.xy), hi = ivec2(uPanelRect.xy + uPanelRect.zw) - 1;
        int n = 0;
        bool edge = edgeMark(m);
        if (fundusMark(m)) {
            for (int j = -${SULC_SEED_R}; j <= ${SULC_SEED_R}; j++) for (int i = -${SULC_SEED_R}; i <= ${SULC_SEED_R}; i++) {
                ivec2 q = P + ivec2(i, j);
                if (q.x < lo.x || q.y < lo.y || q.x > hi.x || q.y > hi.y) continue;
                vec4 t = texelFetch(tMarks, q, 0);
                if (strongBorder(t.r) && !edgeMark(t)) n++;
            }
            if (n < ${SULC_SEED_MIN}) m.r -= 127.0 / 255.0;
        } else {
            for (int j = -uSeedR; j <= uSeedR; j++) for (int i = -uSeedR; i <= uSeedR; i++) {
                ivec2 q = P + ivec2(i, j);
                if (q.x < lo.x || q.y < lo.y || q.x > hi.x || q.y > hi.y) continue;
                vec4 t = texelFetch(tMarks, q, 0);
                if (strongBorder(t.r) && edgeMark(t) == edge) n++;
            }
            if (n < 2 * uSeedR + 1) m.r -= 127.0 / 255.0;     // codes 128..254 (strong) to 1..127 (weak)
        }
    }
    gl_FragColor = m;
}`;

// A hysteresis pass, between the seed and prune passes (folds only): a weak border mark becomes
// strong when it continues a strong one within HYST_R px. It continues it when it faces the same way
// (a mark's offset points across its fold, to the nearer side; within 60°) and lies along the strong
// mark's line rather than beside it: no more than 0.75 px across it. A steep surface seen at a grazing
// angle has weak steps in every pixel beside its lines, and taking those in would thicken the lines.
// Two fundus marks face the same way when their offsets are parallel either way round (SULC_MARK).
// A hidden parcel edge continues only another, and the other marks only one another.
const hystFrag = `
uniform sampler2D tMarks; uniform vec4 uPanelRect;
${MARK_CODE}
void main(){
    ivec2 P = ivec2(floor(gl_FragCoord.xy));
    vec4 m = texelFetch(tMarks, P, 0);
    if (m.r > 0.0 && !strongBorder(m.r)) {
        ivec2 lo = ivec2(uPanelRect.xy), hi = ivec2(uPanelRect.xy + uPanelRect.zw) - 1;
        vec2 o = decBorder(m.rg);
        bool edge = edgeMark(m), continues = false;
        for (int j = -${HYST_R}; j <= ${HYST_R}; j++) for (int i = -${HYST_R}; i <= ${HYST_R}; i++) {
            ivec2 q = P + ivec2(i, j);
            if (q.x < lo.x || q.y < lo.y || q.x > hi.x || q.y > hi.y) continue;
            vec4 t = texelFetch(tMarks, q, 0);
            if (!strongBorder(t.r) || edgeMark(t) != edge) continue;
            vec2 oq = decBorder(t.rg);
            // Across the strong mark's fold; a sulcus a pixel wide (no offset) takes this mark's.
            vec2 n = length(oq) > 0.1 ? normalize(oq) : (length(o) > 0.1 ? normalize(o) : vec2(0.0));
            // A fundus mark's offset points to its ridge from whichever side its pixel lies on, so
            // two fundus marks face the same way when their offsets are parallel either way round.
            float f = length(o) < 0.1 || length(oq) < 0.1 ? 1.0 : dot(normalize(o), normalize(oq));
            bool facing = (fundusMark(m) && fundusMark(t) ? abs(f) : f) > 0.5;
            if (facing && abs(dot(vec2(i, j) + oq - o, n)) <= 0.75) continues = true;
        }
        if (continues) m.r += 127.0 / 255.0;     // codes 1..127 (weak) to 128..254 (strong), same x
    }
    gl_FragColor = m;
}`;

// The prune pass, before the strokes: the weak border marks still left are dropped (no strong line
// reached them), and a mark with fewer than PRUNE_MIN marks of its kind within PRUNE_R px (itself
// included) is a fragment a few pixels long, which a round brush would turn into a blot; it is
// dropped too (for a fundus mark, fewer than SULC_PRUNE_MIN). A line loses no more than its last
// PRUNE_R px or so at each end. A hidden parcel edge counts only other hidden edges, and keeps its
// flag (A, with B = 0) for the stroke pass.
const pruneFrag = `
uniform sampler2D tMarks; uniform vec4 uPanelRect;
${MARK_CODE}
void main(){
    ivec2 P = ivec2(floor(gl_FragCoord.xy));
    vec4 m = texelFetch(tMarks, P, 0);
    if (!strongBorder(m.r)) m.rg = vec2(0.0);
    if (m.r > 0.0 || m.b > 0.0) {
        ivec2 lo = ivec2(uPanelRect.xy), hi = ivec2(uPanelRect.xy + uPanelRect.zw) - 1;
        int nb = 0, ns = 0;
        bool edge = edgeMark(m);
        for (int j = -${PRUNE_R}; j <= ${PRUNE_R}; j++) for (int i = -${PRUNE_R}; i <= ${PRUNE_R}; i++) {
            ivec2 q = P + ivec2(i, j);
            if (q.x < lo.x || q.y < lo.y || q.x > hi.x || q.y > hi.y) continue;
            vec4 t = texelFetch(tMarks, q, 0);
            if (strongBorder(t.r) && edgeMark(t) == edge) nb++;
            if (t.b > 0.0) ns++;
        }
        if (nb < (fundusMark(m) ? ${SULC_PRUNE_MIN} : ${PRUNE_MIN})) m.rg = vec2(0.0);
        if (ns < ${PRUNE_MIN} && m.b > 0.0) m.ba = vec2(0.0);
    }
    gl_FragColor = m;
}`;

// The tiles pass, after the prune pass: one pixel per MARK_TILE × MARK_TILE tile of the marks target,
// 1 where any pixel of the tile holds a border or silhouette mark. The stroke pass reads these first.
const tilesFrag = `
uniform sampler2D tMarks;
void main(){
    ivec2 S = textureSize(tMarks, 0), T0 = ivec2(floor(gl_FragCoord.xy)) * ${MARK_TILE};
    float hit = 0.0;
    for (int j = 0; j < ${MARK_TILE}; j++) for (int i = 0; i < ${MARK_TILE}; i++) {
        ivec2 q = T0 + ivec2(i, j);
        if (q.x >= S.x || q.y >= S.y) continue;
        vec4 m = texelFetch(tMarks, q, 0);
        if (m.r > 0.0 || m.b > 0.0) hit = 1.0;
    }
    gl_FragColor = vec4(hit);
}`;

/** Threshold-aware depth material — discards voxels below the live threshold so
 *  the voxel edge outline recomputes on the fly. Bound to shared voxel uniforms.
 *
 *  A surface sheet (any mesh with an aNoData attribute) is treated as what its colour material
 *  draws: an opaque one-sided skin. Its back faces are dropped, and every fragment the colour pass
 *  paints is kept: no-data grey, the masked medial wall, and sub-threshold cortex once a
 *  surfaceBase colour is set. Without this the depth pass discarded the unpainted medial wall
 *  that the colour pass shows in grey, saw the inside of the lateral cortex behind it, and drew
 *  lateral folds straight through the medial wall.
 *
 *  A sheet pixel drawn as a flat grey that is not cortex (no data, the masked medial wall, or the
 *  atlas's medial wall left in the base colour once an atlas is loaded) is BLANK: it writes B = 2
 *  instead of 1, and the cortex fold marks skip it (FOLD_BLANK). With uBlankOnly set, the pass
 *  only records blank pixels (for a clip target that holds no overlay depth otherwise): every other
 *  sheet pixel still takes part in the depth test but writes no coverage, and voxels are skipped. */
export function makeThresholdDepthMaterial(sharedUniforms) {
    const s = sharedUniforms;
    const uSheet = { value: 0 };
    const uCrispSheet = { value: 0 };
    const uBlankOnly = { value: 0 };
    const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: {
            uThreshold: s.uThreshold,
            uPositiveOnly: s.uPositiveOnly,
            uClusterMin: s.uClusterMin,
            uDepthNearZ: s.uDepthNearZ,
            uDepthFarZ: s.uDepthFarZ,
            uDepthCut: s.uDepthCut,
            uBaseApply: s.uBaseApply,
            uMaskApply: s.uMaskApply,
            uWallKnown: s.uWallKnown,
            uShellDepth: s.uShellDepth, uShellApply: s.uShellApply, uShellTexSize: s.uShellTexSize,
            uSheet, uCrispSheet, uBlankOnly,
            // share the overlay's slice uniforms so the voxel edges follow the cut too
            uSliceType: s.uSliceType, uSliceMode: s.uSliceMode,
            uSliceNormal: s.uSliceNormal, uSliceOffset: s.uSliceOffset,
            uSliceCenter: s.uSliceCenter, uSliceRadius: s.uSliceRadius,
            uSliceMin: s.uSliceMin, uSliceMax: s.uSliceMax,
        },
        vertexShader: `attribute float aValue; attribute float aClusterSize; attribute float aNoData; attribute float aMask;
            varying float vDepth; varying float vT; varying float vC; varying float vNoData; varying float vMask; varying vec4 vClip;
            ${SLICE_VERT_PARS}
            ${CRISP_VERT_PARS}
            void main(){ vec4 p = modelViewMatrix*vec4(position,1.); vDepth=-p.z; vT=aValue; vC=aClusterSize; vNoData=aNoData; vMask=aMask; ${SLICE_VERT_ASSIGN} ${CRISP_VERT_ASSIGN} gl_Position=projectionMatrix*p; vClip=gl_Position; }`,
        fragmentShader: `uniform float uThreshold, uPositiveOnly, uClusterMin, uDepthNearZ, uDepthFarZ, uDepthCut, uBaseApply, uMaskApply, uWallKnown, uSheet, uCrispSheet, uBlankOnly;
            varying float vDepth; varying float vT; varying float vC; varying float vNoData; varying float vMask; varying vec4 vClip;
            uniform sampler2D uShellDepth; uniform float uShellApply; uniform vec2 uShellTexSize;
            ${SLICE_FRAG_PARS}
            ${CRISP_FRAG_PARS}
            void main(){
                if (gbSliceDiscard(vWorldPos)) discard;
                bool sub = abs(vT) < uThreshold || (uPositiveOnly > 0.5 && vT < 0.0);
                bool blank = false;
                float depthSpan = fwidth(vDepth);
                if (uSheet > 0.5) {
                    // Mirror makeSurfaceMaterial (FrontSide): what it paints is solid, what it discards is a hole.
                    if (!gl_FrontFacing) discard;
                    // ...and it paints the visible face of the cortex only (its uShell test). This
                    // pass fills a whole target with the panel's camera, so the panel position comes
                    // from the clip-space position.
                    if (uShellApply > 0.5 && uBaseApply < 0.5) {
                        vec2 suv = clamp(vClip.xy / vClip.w * 0.5 + 0.5, vec2(0.0), vec2(1.0));
                        vec2 sdt = 1.0 / max(uShellTexSize, vec2(1.0));
                        vec4 sh = texture2D(uShellDepth, suv);
                        if (sh.g > 0.5) {
                            float shellZ = sh.r * 500.0;
                            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
                                if (i == 0 && j == 0) continue;
                                vec4 q = texture2D(uShellDepth, clamp(suv + vec2(float(i), float(j)) * sdt, vec2(0.0), vec2(1.0)));
                                if (q.g > 0.5) shellZ = max(shellZ, q.r * 500.0);
                            }
                            if (vDepth > shellZ + 1.5 + min(2.0 * depthSpan, 2.0)) discard;
                        }
                    }
                    bool wall = vMask < 0.5;
                    bool noData = vNoData > 0.5;
                    GbCrisp crisp = gbCrispPick(uCrispSheet);
                    if (crisp.n > 0) {
                        // A crisp parcel edge (CRISP_FRAG_PARS): judge the region this fragment
                        // lies in, as the colour pass does, so outlines follow the same line.
                        vec4 side = gbCrispCand(crisp.best);
                        wall = gbCrispWall(crisp.info, crisp.best);
                        noData = side.r < -0.5;
                        sub = abs(side.a) < uThreshold || (uPositiveOnly > 0.5 && side.a < 0.0);
                    }
                    bool masked = uMaskApply > 0.5 && wall;
                    bool painted = noData || masked || uBaseApply > 0.5;
                    if (sub && !painted) discard;
                    blank = masked || noData || (sub && uWallKnown > 0.5 && wall);
                } else {
                    if (uBlankOnly > 0.5) discard;
                    if (sub) discard;
                    if (vC < uClusterMin) discard;
                }
                float gateZf=clamp((vDepth-uDepthNearZ)/max(uDepthFarZ-uDepthNearZ,1e-3),0.0,1.0); float keepDepth=max(0.02,1.0-clamp(uDepthCut,0.0,1.0)); if(uDepthCut>0.0001 && gateZf>keepDepth) discard;
                gl_FragColor=vec4(vDepth/500.,(uBlankOnly > 0.5 && !blank) ? 0. : 1.,blank ? 2. : uSheet,1.);
            }`,
    });
    // This one material draws every mesh on the overlay's layer (it is the scene override), so
    // "is this a sheet?" is set per draw. A uniform, not an attribute default: the generic value
    // a missing attribute reads is context state in WebGL2, not cached per mesh, so another
    // program can overwrite it between draws.
    mat.onBeforeRender = (_r, _scene, _cam, geometry) => {
        const sheet = geometry.attributes.aNoData ? 1 : 0;
        if (uSheet.value !== sheet) { uSheet.value = sheet; mat.uniformsNeedUpdate = true; }
        // Crisp only for a sheet that carries the crisp attributes, while its overlay has them on.
        const crisp = (sheet && geometry.attributes.aCrispInfo && s.uCrisp && s.uCrisp.value > 0.5) ? 1 : 0;
        if (uCrispSheet.value !== crisp) { uCrispSheet.value = crisp; mat.uniformsNeedUpdate = true; }
    };
    /** Record only the blank sheet pixels (see above) while `on`. */
    mat.setBlankOnly = (on) => { uBlankOnly.value = on ? 1 : 0; };
    return mat;
}

export class OutlinePass {
    constructor(renderer, scene, width, height, opts = {}) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = null;
        this.layer = opts.layer ?? 0;
        this.pr = renderer.getPixelRatio();
        const pw = Math.round(width * this.pr), ph = Math.round(height * this.pr);

        this.depthCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);
        this.depthTarget = new THREE.WebGLRenderTarget(pw, ph, {
            minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.FloatType,
        });
        this.depthMaterial = opts.depthMaterial || new THREE.ShaderMaterial({
            vertexShader: depthVert, fragmentShader: depthFrag, side: THREE.DoubleSide,
            uniforms: sliceUniforms(),   // cortex outline follows a Free Canvas cut (set per panel)
        });
        const col = new THREE.Color(opts.color ?? 0x000000);
        // opts.marks: 'fold' (cortex) or 'region' (subcortex; needs makeRegionDepthMaterial) draws
        // stroked lines (see "Stroked outlines"); without it, the four-tap outline (voxel edges).
        this.marks = opts.marks ?? null;
        this.outlineMaterial = new THREE.ShaderMaterial({
            vertexShader: screenQuadVert,
            fragmentShader: this.marks ? strokeFrag : outlineFrag,
            transparent: true, depthTest: false, depthWrite: false,
            uniforms: {
                tDepth: { value: this.depthTarget.texture },
                tMarks: { value: null },
                tTiles: { value: null },     // the stroke pass's map of tiles with marks (tilesFrag)
                // The current panel's size in device px (set by update()); the shaders step in it.
                uPanelPx: { value: new THREE.Vector2(pw, ph) },
                // mm of the scene per device px in the current panel (set by update()), for the
                // fundus marks' second derivatives (SULC_MARK).
                uMmPerPx: { value: 1 },
                // The current panel's rectangle on the canvas in device px (set by update()), so the
                // stroke pass reads only that panel's marks.
                uPanelRect: { value: new THREE.Vector4(0, 0, pw, ph) },
                // Stroke thickness in device px (see the header).
                uLineWidth: { value: opts.width ?? 1.5 },
                uThreshold: { value: opts.threshold ?? 0.004 },
                uColor: { value: new THREE.Vector3(col.r, col.g, col.b) },
                uOpacity: { value: opts.opacity ?? 1.0 },
                // veil: bind to the shared voxel uniforms so edges fade with the
                // voxels and scale with the veil sliders (uVeilApply=1 for voxels).
                uVeilApply: { value: opts.veil ? 1.0 : 0.0 },
                uNearZ: opts.veil ? opts.veil.uNearZ : { value: 0 },
                uFarZ: opts.veil ? opts.veil.uFarZ : { value: 1 },
                uVeilStrength: opts.veil ? opts.veil.uVeilStrength : { value: 0 },
                uVeilK: opts.veil ? opts.veil.uVeilK : { value: 6 },
                uVeilColor: opts.veil ? opts.veil.uVeilColor : { value: new THREE.Color(0xffffff) },
                // Depth-correct clipping against another layer's depth (set by the
                // engine: the cortex outline clips against the voxel depth).
                uClipDepth: { value: null },
                uClipApply: { value: 0.0 },
                // 1 while uClipDepth holds the overlay sheets: folds inside a blank patch of one
                // (no data, the medial wall) get no mark (FOLD_BLANK). Set per panel by the engine.
                uBlankApply: { value: 0.0 },
                // Stroke strength where a voxel is in front of this line. 0 = occluded (default,
                // so the voxel-edge passes keep their old behaviour); the cortex outline sets it.
                uOverVoxelAlpha: { value: 0.0 },
                // How much nearer a (non-hard) clip surface must be to count as in front of the
                // line: LINE_DEPTH_TOL, or opts.voxelTol (the cortex lines: CORTEX_LINE_VOXEL_TOL).
                uVoxelTol: { value: opts.voxelTol ?? LINE_DEPTH_TOL },
                // 0 = draw silhouette + interior folds together (historical default), 1 = interior
                // only, 2 = silhouette only, 3 = hidden parcel edges only. Set per frame by the engine.
                uBgMode: { value: opts.bgMode ?? 0.0 },
            },
        });
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.outlineMaterial);
        this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
        this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        if (this.marks) {
            // Laid out like the canvas: each panel's marks land where its strokes are drawn.
            this.marksTarget = new THREE.WebGLRenderTarget(pw, ph, {
                minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
            });
            const u = this.outlineMaterial.uniforms;
            this.marksMaterial = new THREE.ShaderMaterial({
                vertexShader: screenQuadVert, fragmentShader: marksFrag(this.marks),
                depthTest: false, depthWrite: false, blending: THREE.NoBlending,
                uniforms: { tDepth: u.tDepth, uPanelPx: u.uPanelPx, uThreshold: u.uThreshold,
                            uClipDepth: u.uClipDepth, uBlankApply: u.uBlankApply, uMmPerPx: u.uMmPerPx },
            });
            this.marksScene = new THREE.Scene();
            this.marksScene.add(new THREE.Mesh(this.quad.geometry, this.marksMaterial));
            // The hysteresis and prune passes ping-pong between the two targets (renderMarks).
            this.prunedTarget = this.marksTarget.clone();
            const pass = (fragmentShader, uniforms = {}) => {
                const material = new THREE.ShaderMaterial({
                    vertexShader: screenQuadVert, fragmentShader,
                    depthTest: false, depthWrite: false, blending: THREE.NoBlending,
                    uniforms: { tMarks: { value: null }, uPanelRect: u.uPanelRect, ...uniforms },
                });
                const scene = new THREE.Scene();
                scene.add(new THREE.Mesh(this.quad.geometry, material));
                return [material, scene];
            };
            [this.seedMaterial, this.seedScene] = pass(seedFrag, { uSeedR: { value: PRUNE_R } });
            [this.hystMaterial, this.hystScene] = pass(hystFrag);
            [this.pruneMaterial, this.pruneScene] = pass(pruneFrag);
            // The tiles pass (tilesFrag) writes one pixel per MARK_TILE × MARK_TILE tile of the marks.
            this.tilesTarget = new THREE.WebGLRenderTarget(tileCount(pw), tileCount(ph), {
                minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
            });
            this.tilesMaterial = new THREE.ShaderMaterial({
                vertexShader: screenQuadVert, fragmentShader: tilesFrag,
                depthTest: false, depthWrite: false, blending: THREE.NoBlending,
                uniforms: { tMarks: { value: null } },
            });
            this.tilesScene = new THREE.Scene();
            this.tilesScene.add(new THREE.Mesh(this.quad.geometry, this.tilesMaterial));
            u.tTiles.value = this.tilesTarget.texture;
        }
        if (this.marks === 'fold') {
            // The tapered fold lines (taperFrag), drawn from the same depth target with the same
            // uniforms as the strokes.
            this.taperMaterial = new THREE.ShaderMaterial({
                vertexShader: screenQuadVert, fragmentShader: taperFrag,
                transparent: true, depthTest: false, depthWrite: false,
                uniforms: this.outlineMaterial.uniforms,
            });
            this.taperScene = new THREE.Scene();
            this.taperScene.add(new THREE.Mesh(this.quad.geometry, this.taperMaterial));
        }
    }

    setSize(width, height) {
        const pw = Math.round(width * this.pr), ph = Math.round(height * this.pr);
        this.depthTarget.setSize(pw, ph);
        if (this.marksTarget) {
            this.marksTarget.setSize(pw, ph); this.prunedTarget.setSize(pw, ph);
            this.tilesTarget.setSize(tileCount(pw), tileCount(ph));
        }
    }

    /** Refresh only this layer's depth field. Used when another line pass must decide ownership
     *  against the current panel before this pass's visible quad is composited. */
    renderDepth(camera) {
        const r = this.renderer;
        const prevOverride = this.scene.overrideMaterial;
        this.depthCamera.copy(camera);
        r.setRenderTarget(this.depthTarget);
        r.setScissorTest(false);
        const prevClear = r.getClearColor(_prevClear), prevAlpha = r.getClearAlpha();
        r.setClearColor(DEPTH_CLEAR, 1);
        r.clear();
        this.depthCamera.layers.set(this.layer);
        this.scene.overrideMaterial = this.depthMaterial;
        r.render(this.scene, this.depthCamera);
        r.setClearColor(prevClear, prevAlpha);
        this.scene.overrideMaterial = prevOverride;
        r.setRenderTarget(null);
    }

    /** Render outline for one viewport (vp in CSS px, GL bottom-left origin). `scissor` ({x,y,w,h},
     *  same units, inside the viewport) optionally limits the strokes to where they can occur, which
     *  saves the stroke pass its search over empty parts of the panel. */
    update(camera, x, y, w, h, scissor = null) {
        const r = this.renderer;
        this.renderDepth(camera);
        const pr = r.getPixelRatio();
        this.outlineMaterial.uniforms.uPanelPx.value.set(w * pr, h * pr);
        if (camera.isOrthographicCamera)
            this.outlineMaterial.uniforms.uMmPerPx.value = (camera.right - camera.left) / (camera.zoom || 1) / Math.max(1, w * pr);
        if (this.marks) this.renderMarks(x, y, w, h, scissor);
        r.setViewport(x, y, w, h);
        if (scissor) r.setScissor(scissor.x, scissor.y, scissor.w, scissor.h);
        else r.setScissor(x, y, w, h);
        r.setScissorTest(true);
        r.render(this.quadScene, this.quadCamera);
    }

    /** The tapered fold lines for one viewport (taperFrag; same units as update()), with the
     *  uniforms as they are now. `depth` false reuses the depth field the last call rendered for
     *  the same panel. */
    updateTapered(camera, x, y, w, h, depth = true) {
        const r = this.renderer;
        if (depth) this.renderDepth(camera);
        const pr = r.getPixelRatio();
        this.outlineMaterial.uniforms.uPanelPx.value.set(w * pr, h * pr);
        r.setViewport(x, y, w, h);
        r.setScissor(x, y, w, h);
        r.setScissorTest(true);
        r.render(this.taperScene, this.quadCamera);
    }

    /** Draw the strokes again from the marks the last update() made for the same panel (same
     *  units), with the uniforms as they are now: the hidden parcel edges (uBgMode 3) in their own
     *  colour and width after the folds. */
    restroke(x, y, w, h) {
        const r = this.renderer;
        r.setViewport(x, y, w, h);
        r.setScissor(x, y, w, h);
        r.setScissorTest(true);
        r.render(this.quadScene, this.quadCamera);
    }

    /** The mark, seed, hysteresis and prune passes for one panel (same units as update()), into the
     *  marks targets at the panel's own place on the canvas; the stroke pass then reads the last of
     *  them. With a scissor, only the marks that strokes inside it can reach: each pass reads a few px
     *  around each mark (seedReach, HYST_R, PRUNE_R), so the passes run that much further out than the
     *  strokes. */
    renderMarks(x, y, w, h, scissor) {
        const r = this.renderer, pr = r.getPixelRatio(), u = this.outlineMaterial.uniforms;
        // Where three.js puts the viewport (it rounds the device-px rectangle).
        u.uPanelRect.value.set(Math.round(x * pr), Math.round(y * pr), Math.round(w * pr), Math.round(h * pr));
        const fold = this.marks === 'fold';
        const steps = fold ? hysteresisSteps(u.uLineWidth.value) : 0;
        const seedR = seedReach(u.uLineWidth.value);
        if (fold) this.seedMaterial.uniforms.uSeedR.value = seedR;
        let sx = x, sy = y, sw = w, sh = h;
        if (scissor) {
            const reads = (fold ? Math.max(seedR, SULC_SEED_R) + steps * HYST_R : 0) + PRUNE_R;
            const pad = (0.5 * u.uLineWidth.value + reads + 4) / pr;   // device px → CSS px
            sx = Math.max(x, scissor.x - pad); sy = Math.max(y, scissor.y - pad);
            sw = Math.min(x + w, scissor.x + scissor.w + pad) - sx;
            sh = Math.min(y + h, scissor.y + scissor.h + pad) - sy;
        }
        // Each pass after the mark pass reads the target the one before wrote, and writes the other.
        let src = this.prunedTarget, dst = this.marksTarget;
        const run = (material, scene) => {
            if (material) material.uniforms.tMarks.value = src.texture;
            r.setRenderTarget(dst);
            r.setViewport(x, y, w, h);
            r.setScissor(sx, sy, sw, sh);
            r.setScissorTest(true);
            r.render(scene, this.quadCamera);
            [src, dst] = [dst, src];
        };
        run(null, this.marksScene);
        if (fold) {
            run(this.seedMaterial, this.seedScene);
            for (let i = 0; i < steps; i++) run(this.hystMaterial, this.hystScene);
        }
        run(this.pruneMaterial, this.pruneScene);
        u.tMarks.value = src.texture;
        // The tiles over the region the passes above wrote (tilesFrag). Tiles on its rim also take in
        // marks from outside it, which can only make the stroke pass search where it need not.
        const rx = Math.round(sx * pr), ry = Math.round(sy * pr);
        const tx0 = Math.floor(rx / MARK_TILE), ty0 = Math.floor(ry / MARK_TILE);
        const tx1 = Math.ceil((rx + Math.round(sw * pr)) / MARK_TILE), ty1 = Math.ceil((ry + Math.round(sh * pr)) / MARK_TILE);
        this.tilesMaterial.uniforms.tMarks.value = src.texture;
        r.setRenderTarget(this.tilesTarget);
        r.setViewport(0, 0, this.tilesTarget.width / pr, this.tilesTarget.height / pr);
        r.setScissor(tx0 / pr, ty0 / pr, (tx1 - tx0) / pr, (ty1 - ty0) / pr);
        r.setScissorTest(true);
        r.render(this.tilesScene, this.quadCamera);
        r.setScissorTest(false);
        r.setRenderTarget(null);
    }

    /** Free GPU resources. Called when the engine is rebuilt (overlay add/remove). */
    dispose() {
        this.depthTarget.dispose();
        this.depthMaterial.dispose();
        this.outlineMaterial.dispose();
        this.taperMaterial?.dispose();
        this.quad.geometry.dispose();
        if (this.marksTarget) {
            this.marksTarget.dispose(); this.prunedTarget.dispose();
            this.marksMaterial.dispose(); this.seedMaterial.dispose();
            this.hystMaterial.dispose(); this.pruneMaterial.dispose();
            this.tilesTarget.dispose(); this.tilesMaterial.dispose();
        }
    }
}
