/**
 * materials.js — config-driven material factories. Browser (three.js) side.
 *
 * - Glass cortex: fresnel transparency + cel shading (view-space headlight).
 * - Anatomy: matte Lambert (occludes voxels behind it; no specular).
 * - Voxel: shiny Phong, OPAQUE (self-occluding "100" look, no transparent pass
 *   snap), with injected threshold-discard + logarithmic depth veil (a colour
 *   effect that tints deep voxels toward the brain colour).
 *
 * Voxel uniforms are created PER ENGINE (not a module global) so multiple
 * configs can coexist (e.g. a headless render in the same process).
 */
import * as THREE from 'three';

// ---- Slicing (Free Canvas) ----------------------------------------------
// A per-panel SDF "cut" shared by EVERY material (voxel, glass, anatomy, and the
// two depth materials in passes.js) so the whole brain slices together and the
// edge/outline passes follow the cut. THREE.clippingPlanes can't do this (materials
// are shared across panels, and it can't express a sphere/box BITE), so we inject a
// world-space discard. uSliceType 0 = off (default), so unsliced panels are untouched.
export function sliceUniforms() {
    return {
        uSliceType: { value: 0 },   // 0 none · 1 plane · 2 sphere · 3 cube
        uSliceMode: { value: 0 },   // 0 keep (show region) · 1 bite (remove region)
        uSliceNormal: { value: new THREE.Vector3(0, 0, 1) },
        uSliceOffset: { value: 0 },
        uSliceCenter: { value: new THREE.Vector3(0, 0, 0) },
        uSliceRadius: { value: 0 },
        uSliceMin: { value: new THREE.Vector3(0, 0, 0) },
        uSliceMax: { value: new THREE.Vector3(0, 0, 0) },
    };
}
// Fragment-stage declarations + the discard predicate (global scope, so it can be
// prepended before main()). Coordinates are world mm (== vertex position; meshes at identity).
// The slice test alone (uniforms + function), usable in a vertex shader as well.
const SLICE_TEST = `
uniform float uSliceType, uSliceMode, uSliceOffset, uSliceRadius;
uniform vec3 uSliceNormal, uSliceCenter, uSliceMin, uSliceMax;
bool gbSliceDiscard(vec3 p){
    if (uSliceType < 0.5) return false;
    bool ins;
    if (uSliceType < 1.5) ins = dot(p, normalize(uSliceNormal)) > uSliceOffset;
    else if (uSliceType < 2.5) ins = length(p - uSliceCenter) < uSliceRadius;
    else ins = all(greaterThan(p, uSliceMin)) && all(lessThan(p, uSliceMax));
    return (uSliceMode < 0.5) ? !ins : ins;
}`;
export const SLICE_FRAG_PARS = `${SLICE_TEST}
varying vec3 vWorldPos;`;
export const SLICE_VERT_PARS = `varying vec3 vWorldPos;`;
export const SLICE_VERT_ASSIGN = `vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;`;

// ---- Crisp parcel edges -------------------------------------------------------------------
// A map that is constant within every parcel of the loaded atlas (a parcel table) is drawn with
// its colour switching on the same smoothed contours the border lines follow, instead of being
// blended across each triangle from its three vertex colours (core/parcel-field.js,
// ringCandidates). aSigned is the border geometry's four signed bit-plane fields, shared with the
// sheet; aCrispInfo packs the provoking vertex's candidate regions (count, colour codes, wall
// flags) and aCrisp0..2 hold their (rgb, value). The renderer adds these attributes only to
// sheets it has set up, and sets uCrisp only then.
export const CRISP_VERT_PARS = `
attribute vec4 aSigned;
attribute float aCrispInfo;
attribute vec4 aCrisp0;
attribute vec4 aCrisp1;
attribute vec4 aCrisp2;
varying vec4 vSigned;
flat varying float vCrispInfo;
flat varying vec4 vCrisp0;
flat varying vec4 vCrisp1;
flat varying vec4 vCrisp2;`;
export const CRISP_VERT_ASSIGN =
    `vSigned = aSigned; vCrispInfo = aCrispInfo; vCrisp0 = aCrisp0; vCrisp1 = aCrisp1; vCrisp2 = aCrisp2;`;
// Which candidate region a fragment lies in. Bit-plane b's field is positive on the side where
// colour bit b is set, so a region with colour code c lies where every plane has c's sign. A
// candidate's violation is how far (mm) the fragment lies on the wrong side of any plane that
// separates the candidates; the fragment takes the candidate with the least violation. Between
// two regions that differ in one plane the violations are +d and -d, so the switch falls exactly
// on that plane's zero contour, which is the drawn line. `gap` is the distance (mm) to the switch
// with the runner-up, for anti-aliasing. n = 0 keeps the per-vertex blend.
export const CRISP_FRAG_PARS = `
varying vec4 vSigned;
flat varying float vCrispInfo;
flat varying vec4 vCrisp0;
flat varying vec4 vCrisp1;
flat varying vec4 vCrisp2;
struct GbCrisp { int n; int best; int second; float gap; int info; };
float gbViolation(int c, int mask) {
    float v = -1e6;
    for (int b = 0; b < 4; b++) {
        if (((mask >> b) & 1) == 0) continue;
        v = max(v, ((c >> b) & 1) == 1 ? -vSigned[b] : vSigned[b]);
    }
    return v;
}
GbCrisp gbCrispPick(float on) {
    GbCrisp r = GbCrisp(0, 0, 1, 1e6, 0);
    if (on < 0.5) return r;
    int info = int(vCrispInfo + 0.5);
    r.n = info & 3; r.info = info;
    if (r.n == 0) return r;
    int c0 = (info >> 2) & 15, c1 = (info >> 6) & 15, c2 = (info >> 10) & 15;
    int mask = 0;
    if (r.n > 1) mask |= c0 ^ c1;
    if (r.n > 2) mask |= (c0 ^ c2) | (c1 ^ c2);
    float v0 = gbViolation(c0, mask);
    float v1 = r.n > 1 ? gbViolation(c1, mask) : 1e6;
    float v2 = r.n > 2 ? gbViolation(c2, mask) : 1e6;
    if (v0 <= v1 && v0 <= v2) { r.best = 0; r.second = v1 <= v2 ? 1 : 2; }
    else if (v1 <= v2) { r.best = 1; r.second = v0 <= v2 ? 0 : 2; }
    else { r.best = 2; r.second = v0 <= v1 ? 0 : 1; }
    float vb = r.best == 0 ? v0 : (r.best == 1 ? v1 : v2);
    float vs = r.second == 0 ? v0 : (r.second == 1 ? v1 : v2);
    r.gap = 0.5 * (vs - vb);
    return r;
}
vec4 gbCrispCand(int k) { return k == 0 ? vCrisp0 : (k == 1 ? vCrisp1 : vCrisp2); }
bool gbCrispWall(int info, int k) { return ((info >> (14 + k)) & 1) == 1; }`;

// ---- Glass cortex --------------------------------------------------------
const glassVert = `
varying vec3 vNormal;
varying vec3 vViewDir;
varying float vViewZ;
${SLICE_VERT_PARS}
void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    vViewZ = -mvPosition.z;
    ${SLICE_VERT_ASSIGN}
    gl_Position = projectionMatrix * mvPosition;
}`;
const glassFrag = `
uniform vec3 uColor;
uniform float uFresnelPower, uMinOpacity, uMaxOpacity, uCelBands;
uniform vec3 uLightDir;
uniform sampler2D uFrontDepth;
uniform float uFrontDepthApply, uFrontDepthTolerance;
uniform vec2 uFrontViewportOrigin, uFrontViewportSize, uFrontTextureSize;
varying vec3 vNormal;
varying vec3 vViewDir;
varying float vViewZ;
${SLICE_FRAG_PARS}
void main() {
    if (gbSliceDiscard(vWorldPos)) discard;
    if (uFrontDepthApply > 0.5) {
        vec2 uv = (gl_FragCoord.xy - uFrontViewportOrigin) / max(uFrontViewportSize, vec2(1.0));
        vec2 tc = clamp(uv, vec2(0.0), vec2(1.0));
        vec2 dt = 1.0 / max(uFrontTextureSize, vec2(1.0));
        vec4 front = texture2D(uFrontDepth, tc);
        if (front.g > 0.5) {
            // At triangle/fold boundaries the centre texel can belong to the neighbouring,
            // slightly nearer triangle. Accept the farthest COVERED sample in a one-texel cross.
            // This is conservative only at the boundary and prevents white pinholes/corner chips;
            // a genuinely hidden fold remains behind all five local front-depth samples.
            float nearestZ = front.r * 500.0;
            vec4 q = texture2D(uFrontDepth, clamp(tc + vec2(dt.x,0.0), vec2(0.0), vec2(1.0))); if(q.g>0.5) nearestZ=max(nearestZ,q.r*500.0);
            q = texture2D(uFrontDepth, clamp(tc - vec2(dt.x,0.0), vec2(0.0), vec2(1.0))); if(q.g>0.5) nearestZ=max(nearestZ,q.r*500.0);
            q = texture2D(uFrontDepth, clamp(tc + vec2(0.0,dt.y), vec2(0.0), vec2(1.0))); if(q.g>0.5) nearestZ=max(nearestZ,q.r*500.0);
            q = texture2D(uFrontDepth, clamp(tc - vec2(0.0,dt.y), vec2(0.0), vec2(1.0))); if(q.g>0.5) nearestZ=max(nearestZ,q.r*500.0);
            if (vViewZ > nearestZ + uFrontDepthTolerance) discard;
        }
    }
    vec3 n = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    vec3 v = normalize(vViewDir);
    float fresnel = pow(1.0 - abs(dot(v, n)), uFresnelPower);
    float alpha = mix(uMinOpacity, uMaxOpacity, fresnel);
    float intensity = 0.5 * dot(n, normalize(uLightDir)) + 0.5;
    intensity = floor(intensity * uCelBands + 0.001) / uCelBands;
    gl_FragColor = vec4(uColor * mix(0.3, 1.0, intensity), alpha);
}`;

export function makeGlassMaterial(glass = {}) {
    const control = Math.max(0, glass.maxOpacity ?? 0.08);
    const maxOpacity = Math.min(1, control);
    const minOpacity = control > 1
        ? Math.min(1, control - 1)
        : Math.min(maxOpacity, glass.minOpacity ?? 0.0);
    return new THREE.ShaderMaterial({
        vertexShader: glassVert,
        fragmentShader: glassFrag,
        transparent: true,
        depthWrite: true,
        side: THREE.FrontSide,
        // The cortex is a translucent, heavily folded sheet. At oblique views several fold edges
        // can land on the same output pixel; ordinary one-sample alpha coverage makes those
        // intersections visibly staircase as cortex alpha rises. The viewer is already created
        // with MSAA, so alpha-to-coverage lets fragment alpha resolve across the multisamples,
        // smoothing those stacked fold boundaries without changing the opacity curve itself.
        alphaToCoverage: false,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        uniforms: {
            uColor: { value: new THREE.Color(glass.color ?? 0xffffff) },
            uFresnelPower: { value: glass.fresnelPower ?? 2.5 },
            uMinOpacity: { value: minOpacity },
            uMaxOpacity: { value: maxOpacity },
            uCelBands: { value: glass.celBands ?? 3.0 },
            uLightDir: { value: new THREE.Vector3(0, 0, 1) },
            uFrontDepth: { value: null },
            uFrontDepthApply: { value: 0.0 },
            uFrontDepthTolerance: { value: 0.6 },
            uFrontViewportOrigin: { value: new THREE.Vector2(0, 0) },
            uFrontViewportSize: { value: new THREE.Vector2(1, 1) },
            uFrontTextureSize: { value: new THREE.Vector2(1, 1) },
            ...sliceUniforms(),
        },
    });
}

// ---- Anatomy (white glass shell) -----------------------------------------
export function makeAnatomyMaterial(anatomy = {}) {
    return makeGlassMaterial({
        color: anatomy.color ?? 0xffffff,
        maxOpacity: anatomy.maxOpacity ?? 0.14,
        fresnelPower: anatomy.fresnelPower ?? 2.0,
    });
}

// ---- Anatomy: OPAQUE shell (per-panel option) ----------------------------
const anatomyOpaqueFrag = `
uniform vec3 uColor;
uniform float uCelBands;
uniform vec3 uLightDir;
varying vec3 vNormal;
varying vec3 vViewDir;
${SLICE_FRAG_PARS}
void main() {
    if (gbSliceDiscard(vWorldPos)) discard;
    vec3 n = gl_FrontFacing ? normalize(vNormal) : -normalize(vNormal);
    float intensity = 0.5 * dot(n, normalize(uLightDir)) + 0.5;
    intensity = floor(intensity * uCelBands + 0.001) / uCelBands;
    gl_FragColor = vec4(uColor * mix(0.97, 1.0, intensity), 1.0);
}`;

export function makeOpaqueAnatomyMaterial(anatomy = {}) {
    return new THREE.ShaderMaterial({
        vertexShader: glassVert,
        fragmentShader: anatomyOpaqueFrag,
        transparent: false,
        depthWrite: true,
        depthTest: true,
        colorWrite: false,
        side: THREE.BackSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
        uniforms: {
            uColor: { value: new THREE.Color(anatomy.opaqueColor ?? 0xffffff) },
            uCelBands: { value: anatomy.celBands ?? 3.0 },
            uLightDir: { value: new THREE.Vector3(0, 0, 1) },
            ...sliceUniforms(),
        },
    });
}

// ---- Anatomy coloured by value (parcel-table subcortex) -------------------
// Flat, unlit and opaque, like a painted parcel on the cortex (emissive 1, lights 0): the screen
// colour is exactly the colormap colour. Each structure's contour, and the border where it meets or
// passes in front of another, comes from the subcortex's region outline (passes.js). It used to come
// from a dark rim where the surface turned edge-on, which on these voxel-built meshes ran as an
// uneven, smudged band beside the outline.
// The per-structure colour is a vertex attribute so ONE material (and one slice write) serves all.
export function makeValueAnatomyMaterial() {
    return new THREE.ShaderMaterial({
        vertexShader: `
attribute vec3 aFlatColor;
varying vec3 vFlatColor;
${SLICE_VERT_PARS}
void main() {
    vFlatColor = aFlatColor;
    ${SLICE_VERT_ASSIGN}
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
        fragmentShader: `
varying vec3 vFlatColor;
${SLICE_FRAG_PARS}
void main() {
    if (gbSliceDiscard(vWorldPos)) discard;
    gl_FragColor = vec4(vFlatColor, 1.0);
    #include <colorspace_fragment>
}`,
        side: THREE.DoubleSide,
        uniforms: { ...sliceUniforms() },
    });
}

// ---- Voxel (shiny, opaque, threshold + depth veil) -----------------------
// ---- Peak colouring (voxel.colorBy 'peak') --------------------------------
// A blob's mesh sits at its edge, where values are close to the threshold, so colouring each
// point by the value under it makes every blob look pale. 'peak' instead marches from each mesh
// vertex along the line of sight through the overlay's value volume (the cropped, thresholded
// two-channel texture the cut face also samples: R = value, G = cluster size) and takes the
// strongest value of ITS blob on that line, which is what a glass-brain maximum-intensity
// projection shows. The march starts with a short grace distance (the smoothed surface lies
// slightly outside the voxels it wraps) and stops where the line leaves the blob or meets a cut,
// so a blob is never coloured by a different blob behind it. A vertex whose march never enters
// supra-threshold tissue (a ray grazing the rim) keeps its own value.
// The march runs in the VERTEX shader: once per vertex and panel, never per pixel, so a large
// headless render costs the same as a small one. The value is interpolated across each triangle
// (the meshes are fine, about a voxel per edge) and mapped to a colour per fragment, following
// core/colormap.js (valueToT + sampleLUT + srgbToLinear) exactly, so 'peak' and 'surface' agree
// wherever the values agree.
export const PEAK_VERT_PARS = `
uniform float uThreshold, uClusterMin;
uniform float uPeakOn, uPeakHasCluster, uPeakStep, uPeakGrace, uPeakMaxSteps;
uniform highp sampler3D uPeakTex;
uniform mat4 uPeakInv;
uniform vec3 uPeakDims;
varying float vPeakVal;
varying float vPeakHit;
${SLICE_TEST}
// Strongest value (carrying the blob's sign) along the line of sight from p0, within the blob
// the line starts in. False when the line never enters supra-threshold tissue.
bool gbPeakValue(vec3 p0, vec3 dir, float sgn, out float peak) {
    float best = -1.0;
    bool entered = false;
    for (int i = 0; i < 640; i++) {
        if (float(i) > uPeakMaxSteps) break;
        float t = float(i) * uPeakStep;
        vec3 p = p0 + dir * t;
        if (gbSliceDiscard(p)) break;
        vec3 tc = ((uPeakInv * vec4(p, 1.0)).xyz + 0.5) / uPeakDims;
        bool outside = any(lessThan(tc, vec3(0.0))) || any(greaterThan(tc, vec3(1.0)));
        vec2 s = outside ? vec2(0.0) : texture(uPeakTex, tc).rg;
        float sv = s.r * sgn;
        bool inside = sv >= uThreshold && (uPeakHasCluster < 0.5 || s.g >= uClusterMin);
        if (inside) { entered = true; best = max(best, sv); }
        else if (entered || t > uPeakGrace) break;
    }
    peak = best * sgn;
    return entered;
}
vec3 gbPeakViewDir(vec3 pw) {
    return isOrthographic
        ? -normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]))
        : normalize(pw - cameraPosition);
}`;
// After vWorldPos is set: the vertex's own value, replaced by its blob's peak when the march hits.
export const PEAK_VERT_ASSIGN = `
vPeakVal = aValue; vPeakHit = 0.0;
if (uPeakOn > 0.5) {
    float gbPk;
    if (gbPeakValue(vWorldPos, gbPeakViewDir(vWorldPos), aValue < 0.0 ? -1.0 : 1.0, gbPk)) { vPeakVal = gbPk; vPeakHit = 1.0; }
}`;
export const PEAK_FRAG_PARS = `
uniform float uPeakOn;
uniform sampler2D uPeakLut;
uniform float uPeakLutN, uPeakMode, uPeakGamma, uPeakHalf, uPeakUseClim, uPeakClimLo, uPeakClimHi;
varying float vPeakVal;
varying float vPeakHit;
float gbPeakT(float v) {
    if (uPeakUseClim > 0.5) {
        float u = clamp((v - uPeakClimLo) / max(uPeakClimHi - uPeakClimLo, 1e-10), 0.0, 1.0);
        if (uPeakMode > 0.5) { float c = 2.0 * u - 1.0; return 0.5 + 0.5 * sign(c) * pow(abs(c), uPeakGamma); }
        return pow(u, uPeakGamma);
    }
    if (uPeakMode > 0.5) return 0.5 + 0.5 * sign(v) * pow(clamp(abs(v) / max(uMaxAbs, 1e-10), 0.0, 1.0), uPeakGamma);
    if (uPeakHalf < -0.5) return 0.5 - 0.5 * pow(clamp(-v / max(uMaxAbs, 1e-10), 0.0, 1.0), uPeakGamma);
    float t = pow(clamp(v / max(uMaxAbs, 1e-10), 0.0, 1.0), uPeakGamma);
    return uPeakHalf > 0.5 ? 0.5 + 0.5 * t : t;
}
vec3 gbPeakSrgbToLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}`;

export function makeSharedVoxelUniforms(style = {}) {
    const v = style.voxel || {};
    const veil = v.veil || {};
    return {
        uThreshold: { value: 0.0 },
        uMaxAbs: { value: 1.0 },
        uPositiveOnly: { value: style.positiveOnly ? 1.0 : 0.0 },
        uClusterMin: { value: v.clusterMin ?? 0.0 },
        uNearZ: { value: 200.0 },
        uFarZ: { value: 400.0 },
        uDepthNearZ: { value: 200.0 },
        uDepthFarZ: { value: 400.0 },
        uDepthCut: { value: v.depthCut ?? 0.0 },
        uDepthMode: { value: 0.0 },
        uOcclusionDepth: { value: null },
        uOcclusionViewportOrigin: { value: new THREE.Vector2() },
        uOcclusionViewportSize: { value: new THREE.Vector2(1, 1) },
        // The cortex's nearest front-facing depth in this panel (renderCortexFrontDepth), which
        // keeps a surface map on the visible face of the cortex. See makeSurfaceMaterial.
        uShellDepth: { value: null },
        uShellApply: { value: 0.0 },
        uShellOrigin: { value: new THREE.Vector2() },
        uShellSize: { value: new THREE.Vector2(1, 1) },
        uShellTexSize: { value: new THREE.Vector2(1, 1) },
        uVeilStrength: { value: veil.strength ?? 0.40 },
        uVeilColor: { value: new THREE.Color(veil.color ?? 0xffffff) },
        uVeilK: { value: veil.k ?? 6.0 },
        uEmissiveBoost: { value: v.emissive ?? 0.6 },
        uGlintAmt: { value: v.specular ?? 0.10 },
        uGlintPow: { value: v.shininess ?? 80 },
        uBaseApply: { value: 0.0 },
        uMaskApply: { value: 0.0 },
        // 1 once an atlas is loaded: aMask then marks the medial wall (0) on every surface sheet,
        // which the threshold depth pass flags so no fold lines are drawn on a blank wall.
        uWallKnown: { value: 0.0 },
        // 1 while every surface sheet of this overlay carries crisp parcel edges (CRISP_VERT_PARS).
        uCrisp: { value: 0.0 },
        uMaskColor: { value: new THREE.Color(0xdcdcdc) },
        uBaseColor: { value: new THREE.Color(0xcccccc) },
        uNoDataColor: { value: new THREE.Color(0xcccccc) },
        // Peak colouring (see PEAK_VERT_PARS). Off until the renderer attaches a value volume.
        uPeakOn: { value: 0.0 },
        uPeakHasCluster: { value: 1.0 },
        uPeakTex: { value: null },
        uPeakInv: { value: new THREE.Matrix4() },
        uPeakDims: { value: new THREE.Vector3(1, 1, 1) },
        uPeakStep: { value: 1.0 },
        uPeakGrace: { value: 3.0 },
        uPeakMaxSteps: { value: 0.0 },
        uPeakLut: { value: null },
        uPeakLutN: { value: 256.0 },
        uPeakMode: { value: 0.0 },
        uPeakGamma: { value: 1.0 },
        uPeakHalf: { value: 0.0 },
        uPeakUseClim: { value: 0.0 },
        uPeakClimLo: { value: 0.0 },
        uPeakClimHi: { value: 1.0 },
        ...sliceUniforms(),
    };
}

export function makeVoxelMaterial(style = {}, shared) {
    const v = style.voxel || {};
    const mat = new THREE.MeshPhongMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        specular: new THREE.Color(0, 0, 0),
        shininess: 1,
    });
    mat.transparent = false;
    mat.depthWrite = true;
    mat.depthTest = true;
    mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, shared);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>',
                `#include <common>\n attribute float aValue;\n attribute float aClusterSize;\n varying float vThreshValue;\n varying float vClusterSize;\n varying float vViewZ;\n ${SLICE_VERT_PARS}\n ${PEAK_VERT_PARS}`)
            .replace('#include <begin_vertex>',
                `#include <begin_vertex>\n vThreshValue = aValue;\n vClusterSize = aClusterSize;`)
            .replace('#include <project_vertex>',
                `#include <project_vertex>\n vViewZ = -mvPosition.z;\n ${SLICE_VERT_ASSIGN}\n ${PEAK_VERT_ASSIGN}`);
        shader.fragmentShader =
            `uniform float uThreshold, uMaxAbs, uPositiveOnly, uClusterMin, uNearZ, uFarZ, uDepthNearZ, uDepthFarZ, uDepthCut, uDepthMode, uVeilStrength, uVeilK, uEmissiveBoost, uGlintAmt, uGlintPow;\n             uniform sampler2D uOcclusionDepth; uniform vec2 uOcclusionViewportOrigin, uOcclusionViewportSize;\n             uniform vec3 uVeilColor;\n             varying float vThreshValue; varying float vClusterSize; varying float vViewZ;\n             ${SLICE_FRAG_PARS}\n${PEAK_FRAG_PARS}\n` + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
            `#include <color_fragment>
             if (gbSliceDiscard(vWorldPos)) discard;
             if (abs(vThreshValue) < uThreshold) discard;
             if (uPositiveOnly > 0.5 && vThreshValue < 0.0) discard;
             if (vClusterSize < uClusterMin) discard;
             float gateZf = clamp((vViewZ - uDepthNearZ) / max(uDepthFarZ - uDepthNearZ, 1e-3), 0.0, 1.0);
             float keepDepth = max(0.02, 1.0 - clamp(uDepthCut, 0.0, 1.0));
             if (uDepthCut > 0.0001 && gateZf > keepDepth) discard;
             if (uDepthMode > 0.5) {
                 vec2 occUv = (gl_FragCoord.xy - uOcclusionViewportOrigin) / max(uOcclusionViewportSize, vec2(1.0));
                 float frontZ = texture2D(uOcclusionDepth, clamp(occUv, vec2(0.0), vec2(1.0))).r * 500.0;
                 if (frontZ < 499.0 && vViewZ > frontZ + 0.35) discard;
             }
             // Colour by the blob's peak along the line of sight (marched per vertex, see PEAK_VERT_PARS).
             if (uPeakOn > 0.5 && vPeakHit > 0.0) {
                 float gbT = gbPeakT(vPeakVal);
                 vec2 gbUv = vec2((gbT * (uPeakLutN - 1.0) + 0.5) / uPeakLutN, 0.5);
                 diffuseColor.rgb = gbPeakSrgbToLinear(texture2D(uPeakLut, gbUv).rgb);
             }
             float zf = clamp((vViewZ - uNearZ) / max(uFarZ - uNearZ, 1e-3), 0.0, 1.0);
             float veil = log(1.0 + uVeilK * zf) / log(1.0 + uVeilK);
             diffuseColor.rgb = mix(diffuseColor.rgb, uVeilColor, veil * uVeilStrength);
             totalEmissiveRadiance += diffuseColor.rgb * uEmissiveBoost;`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
            `{
                vec3 Hg = normalize(vec3(-0.3, 0.4, 1.0) + vec3(0.0, 0.0, 1.0));
                float g = pow(max(dot(normal, Hg), 0.0), max(uGlintPow, 1.0)) * uGlintAmt;
                outgoingLight += vec3(g);
             }
             #include <opaque_fragment>`);
    };
    return mat;
}

// One candidate region of a crisp parcel edge as the surface material paints it, in the same
// order as the per-vertex path: the masked wall, then no data (colour -1, see
// fillCrispCandidates), then below threshold (the base colour, or alpha 0 where the colour pass
// would leave a hole).
const CRISP_SIDE = `
vec4 gbCrispSide(vec4 side, bool wall) {
    if (uMaskApply > 0.5 && wall) return vec4(uMaskColor, 1.0);
    if (side.r < -0.5) return vec4(uNoDataColor, 1.0);
    if (abs(side.a) < uThreshold || (uPositiveOnly > 0.5 && side.a < 0.0))
        return uBaseApply > 0.5 ? vec4(uBaseColor, 1.0) : vec4(0.0);
    return vec4(side.rgb, 1.0);
}`;

export function makeSurfaceMaterial(style = {}, shared) {
    const mat = new THREE.MeshPhongMaterial({
        vertexColors: true, side: THREE.FrontSide,
        specular: new THREE.Color(0, 0, 0), shininess: 1,
    });
    mat.transparent = false; mat.depthWrite = true; mat.depthTest = true;
    mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -4;
    mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, shared);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>',
                `#include <common>\n attribute float aValue;\n attribute float aMask;\n attribute float aNoData;\n varying float vThreshValue;\n varying float vMask;\n varying float vNoData;\n varying float vViewZ;\n ${SLICE_VERT_PARS}\n ${CRISP_VERT_PARS}`)
            .replace('#include <begin_vertex>',
                `#include <begin_vertex>\n vThreshValue = aValue;\n vMask = aMask;\n vNoData = aNoData;\n ${CRISP_VERT_ASSIGN}`)
            .replace('#include <project_vertex>',
                `#include <project_vertex>\n vViewZ = -mvPosition.z;\n ${SLICE_VERT_ASSIGN}`);
        shader.fragmentShader =
            `uniform float uThreshold, uMaxAbs, uPositiveOnly, uNearZ, uFarZ, uDepthNearZ, uDepthFarZ, uDepthCut, uVeilStrength, uVeilK, uEmissiveBoost, uGlintAmt, uGlintPow;\n             uniform vec3 uVeilColor, uBaseColor;\n             uniform float uBaseApply, uMaskApply, uCrisp;\n             uniform vec3 uMaskColor, uNoDataColor;\n             uniform sampler2D uShellDepth; uniform float uShellApply; uniform vec2 uShellOrigin, uShellSize, uShellTexSize;\n             varying float vThreshValue; varying float vMask; varying float vNoData; varying float vViewZ;\n             ${SLICE_FRAG_PARS}\n             ${CRISP_FRAG_PARS}\n             ${CRISP_SIDE}\n` + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
            `#include <color_fragment>
             if (gbSliceDiscard(vWorldPos)) discard;
             float gateZf = clamp((vViewZ - uDepthNearZ) / max(uDepthFarZ - uDepthNearZ, 1e-3), 0.0, 1.0);
             float keepDepth = max(0.02, 1.0 - clamp(uDepthCut, 0.0, 1.0));
             if (uDepthCut > 0.0001 && gateZf > keepDepth) discard;
             // Paint the visible face of the cortex only. Where the map leaves the surface
             // unpainted (no base colour, values below threshold) nothing in the depth buffer
             // hides the folds behind, and a fold wall on the far side of the hemisphere that
             // happens to face the camera used to show through as a sliver of colour. The glass
             // cortex drops its own hidden folds against the same depth field (glassFrag). A map
             // with a base colour paints the whole surface, so the depth buffer already hides
             // what lies behind it, and the test is left out. The
             // farthest covered sample around the pixel, plus some of the depth this fragment
             // spans, keeps a steep visible face whole. That allowance is capped, because a far
             // wall seen edge-on spans tens of millimetres in one pixel.
             float gbViewZSpan = fwidth(vViewZ);
             if (uShellApply > 0.5 && uBaseApply < 0.5) {
                 vec2 gbSuv = clamp((gl_FragCoord.xy - uShellOrigin) / max(uShellSize, vec2(1.0)), vec2(0.0), vec2(1.0));
                 vec2 gbSdt = 1.0 / max(uShellTexSize, vec2(1.0));
                 vec4 gbS = texture2D(uShellDepth, gbSuv);
                 if (gbS.g > 0.5) {
                     float gbShellZ = gbS.r * 500.0;
                     // The farthest covered sample of the 3x3 around this pixel. A multisampled
                     // pixel on a fold's edge is shaded for the surface behind the fold too, while
                     // the depth field holds one surface per pixel, so the neighbours speak for
                     // the samples that see past the edge.
                     for (int gbJ = -1; gbJ <= 1; gbJ++) for (int gbI = -1; gbI <= 1; gbI++) {
                         if (gbI == 0 && gbJ == 0) continue;
                         vec4 gbQ = texture2D(uShellDepth, clamp(gbSuv + vec2(float(gbI), float(gbJ)) * gbSdt, vec2(0.0), vec2(1.0)));
                         if (gbQ.g > 0.5) gbShellZ = max(gbShellZ, gbQ.r * 500.0);
                     }
                     if (vViewZ > gbShellZ + 1.5 + min(2.0 * gbViewZSpan, 2.0)) discard;
                 }
             }
             // Millimetres per screen pixel, from the bit-plane fields' screen gradients (a
             // distance field has a unit gradient in mm), taken before any branch so that the
             // derivatives are defined.
             vec4 gbDx = dFdx(vSigned), gbDy = dFdy(vSigned);
             float gbMmPerPx = max(max(length(vec2(gbDx.x, gbDy.x)), length(vec2(gbDx.y, gbDy.y))),
                                   max(length(vec2(gbDx.z, gbDy.z)), length(vec2(gbDx.w, gbDy.w))));
             bool gbMasked = uMaskApply > 0.5 && vMask < 0.5;
             bool gbSub = abs(vThreshValue) < uThreshold
                       || (uPositiveOnly > 0.5 && vThreshValue < 0.0);
             GbCrisp gbC = gbCrispPick(uCrisp);
             if (gbC.n > 0) {
                 // The fragment takes its own region's colour, so the colour changes under the
                 // border line. Within half a pixel of the switch the runner-up is blended in by
                 // its coverage: an anti-aliased edge even where no line is drawn over it.
                 vec4 gbBest = gbCrispSide(gbCrispCand(gbC.best), gbCrispWall(gbC.info, gbC.best));
                 if (gbBest.a < 0.5) discard;
                 vec4 gbNext = gbCrispSide(gbCrispCand(gbC.second), gbCrispWall(gbC.info, gbC.second));
                 float gbCover = (gbC.n < 2 || gbNext.a < 0.5) ? 1.0
                     : clamp(0.5 + gbC.gap / max(gbMmPerPx, 1e-6), 0.0, 1.0);
                 diffuseColor.rgb = mix(gbNext.rgb, gbBest.rgb, gbCover);
             } else if (gbMasked) {
                 diffuseColor.rgb = uMaskColor;
             } else if (vNoData > 0.5) {
                 // No measurement here (NaN / unmodelled vertex): a flat grey at ANY threshold,
                 // never a colormap colour and never a hole.
                 diffuseColor.rgb = uNoDataColor;
             } else if (gbSub) {
                 if (uBaseApply < 0.5) discard;
                 diffuseColor.rgb = uBaseColor;
             }
             float zf = clamp((vViewZ - uNearZ) / max(uFarZ - uNearZ, 1e-3), 0.0, 1.0);
             float veil = log(1.0 + uVeilK * zf) / log(1.0 + uVeilK);
             diffuseColor.rgb = mix(diffuseColor.rgb, uVeilColor, veil * uVeilStrength);
             totalEmissiveRadiance += diffuseColor.rgb * uEmissiveBoost;`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
            `{
                vec3 Hg = normalize(vec3(-0.3, 0.4, 1.0) + vec3(0.0, 0.0, 1.0));
                float g = pow(max(dot(normal, Hg), 0.0), max(uGlintPow, 1.0)) * uGlintAmt;
                outgoingLight += vec3(g);
             }
             #include <opaque_fragment>`);
    };
    return mat;
}
