// Background grading for the compose page: calms the game screenshot so the flat-colour walklings stand out of it.
// Applied to the backdrop only, never to the figures, in CIE Lab:
//   lift   the darkest the backdrop may get (Lab L, 0..100). Shadows are eased up to it along a smooth curve that
//          joins the untouched tones at L = 2 * lift, so the dark walklings (black head L 18, purple chest 20, brown
//          28, dark red belly 29, navy head 30) stay darker than anything behind them.
//   level  lightness above `lift` is scaled by this: below 1 darkens the mid-tones and the lights (the pink bodies,
//          L 73, then stand out from light walls as well), above 1 brightens.
//   sat    chroma scale: the walklings are fully saturated, a greyer backdrop lets them pop and keeps the red floors
//          from merging with the red bodies.
// Chosen by the user (2026-12-15) from eight tries on their scenes: option 7, "shadows lifted + saturation down",
// made darker; renders/_bg_options_*.jpg has the tries.

import * as THREE from 'three';

export interface BgGrade {
  on: boolean;
  lift: number;
  level: number;
  sat: number;
}

export const DEFAULT_GRADE: BgGrade = {on: true, lift: 36, level: 0.82, sat: 0.7};

// sRGB <-> linear tables
const toLin = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  toLin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const STEPS = 4096;
const toSrgb = new Uint8ClampedArray(STEPS + 1);
for (let i = 0; i <= STEPS; i++) {
  const c = i / STEPS;
  toSrgb[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}
const encode = (v: number) => toSrgb[v <= 0 ? 0 : v >= 1 ? STEPS : (v * STEPS + 0.5) | 0];

// Lab (D65)
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const f = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
const finv = (t: number) => {
  const c = t * t * t;
  return c > EPS ? c : (116 * t - 16) / KAPPA;
};

/** the tone curve on Lab lightness */
export const gradeLightness = (L: number, g: Pick<BgGrade, 'lift' | 'level'>) => {
  const {lift, level} = g;
  // below 2 * lift: lift + L^2 / (4 lift), which is lift at 0 and meets L with slope 1 at 2 * lift
  if (lift > 0 && L < 2 * lift) L = lift + (Math.max(L, 0) * Math.max(L, 0)) / (4 * lift);
  return lift + (L - lift) * level;
};

/** grade RGBA pixels in place */
export const gradePixels = (d: Uint8ClampedArray, g: BgGrade) => {
  const {lift, level, sat} = g;
  const knee = 2 * lift;
  for (let i = 0; i < d.length; i += 4) {
    const r = toLin[d[i]];
    const gr = toLin[d[i + 1]];
    const b = toLin[d[i + 2]];
    const fx = f((0.4124 * r + 0.3576 * gr + 0.1805 * b) / 0.95047);
    const fy = f(0.2126 * r + 0.7152 * gr + 0.0722 * b);
    const fz = f((0.0193 * r + 0.1192 * gr + 0.9505 * b) / 1.08883);
    let L = 116 * fy - 16;
    const A = 500 * (fx - fy) * sat;
    const B = 200 * (fy - fz) * sat;
    if (lift > 0 && L < knee) {
      const l = L > 0 ? L : 0;
      L = lift + (l * l) / (4 * lift);
    }
    L = lift + (L - lift) * level;
    const ny = (L + 16) / 116;
    const X = finv(ny + A / 500) * 0.95047;
    const Y = finv(ny);
    const Z = finv(ny - B / 200) * 1.08883;
    d[i] = encode(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
    d[i + 1] = encode(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
    d[i + 2] = encode(0.0557 * X - 0.204 * Y + 1.057 * Z);
  }
};

// ---------------------------------------------------------------- the same grade on the GPU, for live sliders
// (gradePixels takes about a second on a 2560 x 1600 frame; this redraws within a frame)

const FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D map;
uniform float lift;
uniform float level;
uniform float sat;
const float EPS = 216.0 / 24389.0;
const float KAPPA = 24389.0 / 27.0;
float toLin(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
float toSrgb(float c) { c = clamp(c, 0.0, 1.0); return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055; }
float f(float t) { return t > EPS ? pow(t, 1.0 / 3.0) : (KAPPA * t + 16.0) / 116.0; }
float finv(float t) { float c = t * t * t; return c > EPS ? c : (116.0 * t - 16.0) / KAPPA; }
void main() {
  vec3 s = texture(map, vUv).rgb;
  vec3 l = vec3(toLin(s.r), toLin(s.g), toLin(s.b));
  float fx = f(dot(l, vec3(0.4124, 0.3576, 0.1805)) / 0.95047);
  float fy = f(dot(l, vec3(0.2126, 0.7152, 0.0722)));
  float fz = f(dot(l, vec3(0.0193, 0.1192, 0.9505)) / 1.08883);
  float L = 116.0 * fy - 16.0;
  float A = 500.0 * (fx - fy) * sat;
  float B = 200.0 * (fy - fz) * sat;
  if (lift > 0.0 && L < 2.0 * lift) { float m = max(L, 0.0); L = lift + m * m / (4.0 * lift); }
  L = lift + (L - lift) * level;
  float ny = (L + 16.0) / 116.0;
  vec3 xyz = vec3(finv(ny + A / 500.0) * 0.95047, finv(ny), finv(ny - B / 200.0) * 1.08883);
  vec3 rgb = vec3(dot(xyz, vec3(3.2406, -1.5372, -0.4986)), dot(xyz, vec3(-0.9689, 1.8758, 0.0415)), dot(xyz, vec3(0.0557, -0.204, 1.057)));
  outColor = vec4(toSrgb(rgb.r), toSrgb(rgb.g), toSrgb(rgb.b), 1.0);
}`;

const VERT = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** a small renderer of its own that draws a graded copy of an image; its canvas can be drawn from at any time */
export const makeGrader = () => {
  const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer: true, alpha: false});
  renderer.setPixelRatio(1);
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {map: {value: null}, lift: {value: 0}, level: {value: 1}, sat: {value: 1}},
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.Camera();
  let texture: THREE.Texture | null = null;
  let source: TexImageSource | null = null;
  return {
    canvas: renderer.domElement,
    draw(img: HTMLImageElement, w: number, h: number, g: BgGrade) {
      if (source !== img) {
        texture?.dispose();
        texture = new THREE.Texture(img);
        texture.colorSpace = THREE.NoColorSpace;
        texture.generateMipmaps = false;
        texture.minFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        source = img;
      }
      const u = material.uniforms;
      u.map.value = texture;
      u.lift.value = g.lift;
      u.level.value = g.level;
      u.sat.value = g.sat;
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
      return renderer.domElement;
    },
  };
};
