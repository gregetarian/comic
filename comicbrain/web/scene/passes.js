/**
 * passes.js — depth-edge outline pass + its depth materials. Browser side.
 *
 * Renders a layer's view-space depth into a device-resolution target, then a
 * screen-space quad detects depth discontinuities → silhouette lines. Separate
 * passes draw cortex and subcortex line art; per-overlay passes draw faint voxel edges
 * with threshold-aware depth materials so those edges track the live slider.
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
import { sliceUniforms, SLICE_FRAG_PARS, SLICE_VERT_PARS, SLICE_VERT_ASSIGN } from './materials.js?v=region-v1';

/** Clear colour for every depth target: red = (R 1, G 0) = "far, no coverage".
 *  A colour primary is a fixed point of the sRGB transfer function, so it survives
 *  whichever colour space three.js picks for the clear regardless of render target. */
export const DEPTH_CLEAR = new THREE.Color(1, 0, 0);
const _prevClear = new THREE.Color();   // scratch for save/restore around a depth-target clear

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

/** Depth material for the subcortex outline. Besides depth and coverage it writes a REGION KEY in
 *  alpha: the drawn mesh's `userData.regionId` (1, 2, ...), plus 0.5 on a back face (the inside of
 *  a structure seen through a cut). The region outline strokes wherever that key changes: each
 *  structure's contour and the border between two structures, never the small depth steps inside
 *  one structure. One material draws every mesh on the layer, so the id is set per draw. */
export function makeRegionDepthMaterial(side = THREE.DoubleSide) {
    const uRegion = { value: 1 };
    const mat = new THREE.ShaderMaterial({
        vertexShader: depthVert,
        fragmentShader: `uniform float uRegion; varying float vDepth;
${SLICE_FRAG_PARS}
void main(){ if (gbSliceDiscard(vWorldPos)) discard; gl_FragColor = vec4(vDepth/500., 1., 0., uRegion + (gl_FrontFacing ? 0.0 : 0.5)); }`,
        side,
        uniforms: { uRegion, ...sliceUniforms() },
    });
    mat.onBeforeRender = (_r, _scene, _cam, _geometry, object) => {
        const id = object.userData.regionId ?? 1;
        if (uRegion.value !== id) { uRegion.value = id; mat.uniformsNeedUpdate = true; }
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
uniform sampler2D tDepth; uniform vec2 uResolution; uniform float uLineWidth, uThreshold, uOpacity; uniform vec3 uColor;
uniform float uVeilApply, uNearZ, uFarZ, uVeilStrength, uVeilK; uniform vec3 uVeilColor;
uniform sampler2D uClipDepth; uniform float uClipApply, uOverVoxelAlpha, uClipOverlapMode, uBgMode;
varying vec2 vUv;
void main(){
    vec2 texel = 1.0/uResolution; float w = uLineWidth;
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
    // (so the buried line reads as a muted/greyed version of the blob it crosses).
    if (uClipApply > 0.5 && s > 0.0) {
        float surfNear = min(min(min(c,l),min(r,u)),d);   // closest surface sample (depth/500)
        vec4 clipSample = texture2D(uClipDepth, vUv);
        float rawClip = clipSample.r;
        float vd = abs(rawClip);
        if (clipSample.g > 0.5 && vd < 0.999) {
            // Negative depth is a HARD anatomical/MRI occluder: it only hides the line when
            // that surface is actually nearer than the cortex sample. Statistical voxels are
            // different: the vox-alpha control is a screen-overlap control, so a voxel visible
            // through the glass cortex should attenuate the cortex line even when it sits behind
            // the front cortical sheet. Keep the old depth-only rule for voxel-edge passes.
            // A painted surface sheet (B = 1) lies ON the cortex, so its folds are the cortex's own
            // folds: ink drawn over paint. It takes the depth-only rule, which keeps a line on the
            // sheet and still hides one genuinely behind it.
            if (rawClip < 0.0) {
                if (vd < surfNear - 0.0008) s = 0.0;
            } else if (uClipOverlapMode > 0.5 && clipSample.b < 0.5) {
                s *= uOverVoxelAlpha;
            } else if (vd < surfNear - 0.0008) {
                s *= uOverVoxelAlpha;
            }
        }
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

// Longest march (device px) of the region outline: half the widest stroke it can draw.
const MAX_REGION_STEPS = 64;

/** Region outline, for the subcortex (renders from makeRegionDepthMaterial's target).
 *
 *  A stroke of half-width uLineWidth is centred on every boundary where the region key changes:
 *  background to structure (the contour) or one structure to another. Each pixel marches outwards
 *  in 8 directions, one depth-target texel at a time (the same unit as the depth-edge outline's
 *  width, so both kinds of line match in a panel), and takes the distance to the first different
 *  key; the stroke covers pixels nearer than the half-width. Its edge is anti-aliased from a
 *  quarter-texel estimate of where each ray crosses the boundary. Two things set it apart from the
 *  depth-edge outline above. It never strokes a depth step inside one structure, so the bumps and
 *  creases of a mesh built from 1 mm voxels cannot leave short dashes. And a feature thinner than
 *  the stroke is stroked whole, where four taps a fixed distance apart drew a double line either
 *  side of it. The full-length march also keeps the stroke the same width at every angle (four
 *  axis taps make diagonals about 30% thinner).
 *
 *  uBgMode keeps its meaning: 0 = contours and borders, 1 = borders only (no stroke within reach
 *  of the background), 2 = contours only. */
const regionOutlineFrag = `
uniform sampler2D tDepth; uniform vec2 uResolution; uniform float uLineWidth, uOpacity; uniform vec3 uColor;
uniform sampler2D uClipDepth; uniform float uClipApply, uOverVoxelAlpha, uClipOverlapMode, uBgMode;
varying vec2 vUv;
float regionKey(vec2 uv) { vec4 t = texture2D(tDepth, uv); return t.g > 0.5 ? t.a : 0.0; }   // 0 = empty
// Where between lo (same key as kC) and hi (a different key) the ray crosses the boundary: two
// halvings place it to a quarter texel, which gives the stroke's edge its anti-aliasing.
float crossing(vec2 dir, float lo, float hi, float kC, bool cov) {
    for (int j = 0; j < 2; j++) {
        float mid = 0.5 * (lo + hi);
        float kM = regionKey(vUv + dir * mid);
        bool differs = cov ? ((kM == 0.0) != (kC == 0.0)) : (kM != kC);
        if (differs) hi = mid; else lo = mid;
    }
    return 0.5 * (lo + hi);
}
void main(){
    vec2 texel = 1.0/uResolution;
    vec4 C = texture2D(tDepth, vUv);
    float kC = C.g > 0.5 ? C.a : 0.0;
    float h = uLineWidth;
    float dKey = 1e4, dCov = 1e4;        // distance to the nearest key change / coverage change
    float near = C.g > 0.5 ? C.r : 1.0;  // nearest structure depth within reach (for the clip test)
    // March each direction to its first key change and its first coverage change (whole texels),
    // keeping the nearest of each; only those two crossings are then placed to a quarter texel.
    float rKey = 1e4, rCov = 1e4;
    vec2 dirKey = vec2(0.0), dirCov = vec2(0.0);
    for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.78539816;
        vec2 dir = vec2(cos(a), sin(a)) * texel;
        bool keyFound = false;
        for (int k = 1; k <= ${MAX_REGION_STEPS}; k++) {
            float r = float(k);
            if (r > h + 1.0) break;
            vec4 S = texture2D(tDepth, vUv + dir * r);
            float kS = S.g > 0.5 ? S.a : 0.0;
            if (S.g > 0.5) near = min(near, S.r);
            if (!keyFound && kS != kC) {
                keyFound = true;
                if (r < rKey) { rKey = r; dirKey = dir; }
            }
            if ((kS == 0.0) != (kC == 0.0)) {
                if (r < rCov) { rCov = r; dirCov = dir; }
                break;
            }
        }
    }
    // A crossing in (r-1, r) only needs placing when it can land on the stroke's edge.
    if (rKey < 1e3) dKey = rKey > h - 0.5 ? crossing(dirKey, rKey - 1.0, rKey, kC, false) : rKey - 0.5;
    if (rCov < 1e3) dCov = rCov > h - 0.5 ? crossing(dirCov, rCov - 1.0, rCov, kC, true) : rCov - 0.5;
    float s = clamp(h + 0.5 - (uBgMode > 1.5 ? dCov : dKey), 0.0, 1.0);
    if (uBgMode > 0.5 && uBgMode < 1.5 && (kC == 0.0 || dCov <= h)) s = 0.0;
    if (uClipApply > 0.5 && s > 0.0) {
        vec4 clipSample = texture2D(uClipDepth, vUv);
        float rawClip = clipSample.r;
        float vd = abs(rawClip);
        if (clipSample.g > 0.5 && vd < 0.999) {
            if (rawClip < 0.0) {
                if (vd < near - 0.0008) s = 0.0;
            } else if (uClipOverlapMode > 0.5 && clipSample.b < 0.5) {
                s *= uOverVoxelAlpha;
            } else if (vd < near - 0.0008) {
                s *= uOverVoxelAlpha;
            }
        }
    }
    gl_FragColor = vec4(uColor, s*uOpacity);
}`;

/** Threshold-aware depth material — discards voxels below the live threshold so
 *  the voxel edge outline recomputes on the fly. Bound to shared voxel uniforms.
 *
 *  A surface sheet (any mesh with an aNoData attribute) is treated as what its colour material
 *  draws: an opaque one-sided skin. Its back faces are dropped, and every fragment the colour pass
 *  paints is kept: no-data grey, the masked medial wall, and sub-threshold cortex once a
 *  surfaceBase colour is set. Without this the depth pass discarded the unpainted medial wall
 *  that the colour pass shows in grey, saw the inside of the lateral cortex behind it, and drew
 *  lateral folds straight through the medial wall. */
export function makeThresholdDepthMaterial(sharedUniforms) {
    const s = sharedUniforms;
    const uSheet = { value: 0 };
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
            uSheet,
            // share the overlay's slice uniforms so the voxel edges follow the cut too
            uSliceType: s.uSliceType, uSliceMode: s.uSliceMode,
            uSliceNormal: s.uSliceNormal, uSliceOffset: s.uSliceOffset,
            uSliceCenter: s.uSliceCenter, uSliceRadius: s.uSliceRadius,
            uSliceMin: s.uSliceMin, uSliceMax: s.uSliceMax,
        },
        vertexShader: `attribute float aValue; attribute float aClusterSize; attribute float aNoData; attribute float aMask;
            varying float vDepth; varying float vT; varying float vC; varying float vNoData; varying float vMask;
            ${SLICE_VERT_PARS}
            void main(){ vec4 p = modelViewMatrix*vec4(position,1.); vDepth=-p.z; vT=aValue; vC=aClusterSize; vNoData=aNoData; vMask=aMask; ${SLICE_VERT_ASSIGN} gl_Position=projectionMatrix*p; }`,
        fragmentShader: `uniform float uThreshold, uPositiveOnly, uClusterMin, uDepthNearZ, uDepthFarZ, uDepthCut, uBaseApply, uMaskApply, uSheet;
            varying float vDepth; varying float vT; varying float vC; varying float vNoData; varying float vMask;
            ${SLICE_FRAG_PARS}
            void main(){
                if (gbSliceDiscard(vWorldPos)) discard;
                bool sub = abs(vT) < uThreshold || (uPositiveOnly > 0.5 && vT < 0.0);
                if (uSheet > 0.5) {
                    // Mirror makeSurfaceMaterial (FrontSide): what it paints is solid, what it discards is a hole.
                    if (!gl_FrontFacing) discard;
                    bool painted = vNoData > 0.5 || (uMaskApply > 0.5 && vMask < 0.5) || uBaseApply > 0.5;
                    if (sub && !painted) discard;
                } else {
                    if (sub) discard;
                    if (vC < uClusterMin) discard;
                }
                float gateZf=clamp((vDepth-uDepthNearZ)/max(uDepthFarZ-uDepthNearZ,1e-3),0.0,1.0); float keepDepth=max(0.02,1.0-clamp(uDepthCut,0.0,1.0)); if(uDepthCut>0.0001 && gateZf>keepDepth) discard;
                gl_FragColor=vec4(vDepth/500.,1.,uSheet,1.);
            }`,
    });
    // This one material draws every mesh on the overlay's layer (it is the scene override), so
    // "is this a sheet?" is set per draw. A uniform, not an attribute default: the generic value
    // a missing attribute reads is context state in WebGL2, not cached per mesh, so another
    // program can overwrite it between draws.
    mat.onBeforeRender = (_r, _scene, _cam, geometry) => {
        const sheet = geometry.attributes.aNoData ? 1 : 0;
        if (uSheet.value !== sheet) { uSheet.value = sheet; mat.uniformsNeedUpdate = true; }
    };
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
        this.outlineMaterial = new THREE.ShaderMaterial({
            // opts.regions: stroke region-key changes (subcortex; needs makeRegionDepthMaterial)
            vertexShader: screenQuadVert, fragmentShader: opts.regions ? regionOutlineFrag : outlineFrag,
            transparent: true, depthTest: false, depthWrite: false,
            uniforms: {
                tDepth: { value: this.depthTarget.texture },
                uResolution: { value: new THREE.Vector2(pw, ph) },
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
                // Stroke strength where a voxel is in front of this line. 0 = occluded (default,
                // so the voxel-edge passes keep their old behaviour); the cortex outline sets it.
                uOverVoxelAlpha: { value: 0.0 },
                // Cortex lines use screen-space voxel overlap; voxel/subcortex edge passes keep
                // depth-only clipping so they do not suppress themselves.
                uClipOverlapMode: { value: 0.0 },
                // 0 = draw silhouette + interior folds together (historical default), 1 = interior
                // only, 2 = silhouette only. Set per frame by the engine.
                uBgMode: { value: opts.bgMode ?? 0.0 },
            },
        });
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.outlineMaterial);
        this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
        this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    }

    setSize(width, height) {
        const pw = Math.round(width * this.pr), ph = Math.round(height * this.pr);
        this.depthTarget.setSize(pw, ph);
        this.outlineMaterial.uniforms.uResolution.value.set(pw, ph);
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
     *  saves the region pass its per-pixel march over empty parts of the panel. */
    update(camera, x, y, w, h, scissor = null) {
        const r = this.renderer;
        this.renderDepth(camera);
        r.setViewport(x, y, w, h);
        if (scissor) r.setScissor(scissor.x, scissor.y, scissor.w, scissor.h);
        else r.setScissor(x, y, w, h);
        r.setScissorTest(true);
        r.render(this.quadScene, this.quadCamera);
    }

    /** Free GPU resources. Called when the engine is rebuilt (overlay add/remove). */
    dispose() {
        this.depthTarget.dispose();
        this.depthMaterial.dispose();
        this.outlineMaterial.dispose();
        this.quad.geometry.dispose();
    }
}
