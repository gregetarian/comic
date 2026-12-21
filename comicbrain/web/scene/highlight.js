/**
 * highlight.js: the outline and glow around the highlighted part of a surface map. Browser side.
 *
 * core/highlight-field.js gives every vertex its signed distance (mm along the surface) to the
 * boundary of the highlighted patches, positive inside. The line is drawn where that field
 * crosses zero, by the method of the parcel borders (scene/parcellation.js): |s| / |grad s| is the
 * distance to the crossing in screen pixels, so the stroke keeps one pixel width at any zoom and
 * may cross a triangle anywhere. The glow covers the negative side only. It is strongest at the
 * boundary and fades to nothing `uGlowRadius` mm away, so it starts sharply at the outline and
 * spreads outwards over the surface.
 *
 * Line and glow are two meshes on one geometry, so that the glow can be drawn under the parcel
 * borders and the line over them.
 */
import * as THREE from 'three';
import { sliceUniforms, SLICE_FRAG_PARS, SLICE_VERT_PARS, SLICE_VERT_ASSIGN } from './materials.js?v=hl-v1';

const vert = `
attribute float aHi;
varying float vS;
${SLICE_VERT_PARS}
void main(){
    vS = aHi;
    vec4 p = modelViewMatrix * vec4(position, 1.0);
    ${SLICE_VERT_ASSIGN}
    gl_Position = projectionMatrix * p;
}`;

// length(vec2(dFdx, dFdy)), not fwidth(): see borderFrag in parcellation.js.
const frag = `
uniform vec3 uColor;
uniform float uHalfWidth, uOpacity, uGlow, uGlowRadius;
varying float vS;
${SLICE_FRAG_PARS}
void main(){
    if (gbSliceDiscard(vWorldPos)) discard;
    float g = max(length(vec2(dFdx(vS), dFdy(vS))), 1e-6);
    float a;
    if (uGlow > 0.5) {
        // Outside only, with a one-pixel anti-aliased start at the boundary.
        float outside = clamp(0.5 - vS / g, 0.0, 1.0);
        float x = clamp(-vS / max(uGlowRadius, 1e-6), 0.0, 1.0);
        a = outside * (1.0 - x) * (1.0 - x) * uOpacity;
    } else {
        a = (1.0 - smoothstep(uHalfWidth - 0.7, uHalfWidth + 0.7, abs(vS) / g)) * uOpacity;
    }
    if (a <= 0.003) discard;
    gl_FragColor = vec4(uColor, a);
}`;

function material(glow) {
    return new THREE.ShaderMaterial({
        vertexShader: vert, fragmentShader: frag,
        transparent: true, depthTest: true,
        depthWrite: false,            // paint on a surface that is already in the depth buffer
        side: THREE.FrontSide,
        // The offset of the parcel borders, so all three win against the sheet they lie on.
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
        uniforms: {
            uColor: { value: new THREE.Vector3(0, 0, 0) },
            uHalfWidth: { value: 2.5 }, uOpacity: { value: 1.0 },
            uGlow: { value: glow ? 1 : 0 }, uGlowRadius: { value: 0 },
            ...sliceUniforms(),
        },
    });
}

const _c = new THREE.Color();

/** The pair of materials one overlay's highlight is drawn with. */
export function makeHighlightMaterials(hs) {
    const mats = { line: material(false), glow: material(true) };
    applyHighlightStyle(mats, hs);
    return mats;
}

/** Push a resolved highlight style (core/highlight-field.js, highlightStyle) into the materials.
 *  `scale` multiplies the line width, for a save at a higher pixel ratio. */
export function applyHighlightStyle(mats, hs, scale = 1) {
    _c.set(hs.color);
    mats.line.uniforms.uColor.value.set(_c.r, _c.g, _c.b);
    mats.line.uniforms.uHalfWidth.value = hs.width * 0.5 * scale;
    mats.line.uniforms.uOpacity.value = hs.opacity;
    _c.set(hs.glow.color);
    mats.glow.uniforms.uColor.value.set(_c.r, _c.g, _c.b);
    mats.glow.uniforms.uGlowRadius.value = hs.glow.radius;
    mats.glow.uniforms.uOpacity.value = hs.glow.opacity;
}

/** A geometry that shares `positions` and `index` with the sheet and carries the field. */
export function makeHighlightGeometry(positions, index, field) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', positions);
    g.setIndex(index);
    g.setAttribute('aHi', new THREE.BufferAttribute(field, 1));
    return g;
}

/** Free a highlight geometry's own buffer. Its positions and index belong to the sheet. */
export function disposeHighlightGeometry(g) {
    g.deleteAttribute('position');
    g.setIndex(null);
    g.dispose();
}
