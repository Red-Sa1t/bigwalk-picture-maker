import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// Props, read off the official press stills (bigwalk.game, May 2025 set; still 01 has most of them) and the user's
// screenshots:
//   walkie     yellow walkie-talkie: orange push-to-talk on the side, dark speaker panel, round mic grille,
//              little red / green / blue buttons and an orange lamp, black stub antenna with a red tip; as big
//              as the radio
//   radio      teal radio transmitter: a big rounded box, two grey arrow buttons, a knob, telescopic antenna
//   megaphone  after the user's red-room screenshot: a long orange body with a pistol grip under it, a white bell
//              with a dark rim
//   bulb       the light bulb: a big red ball (wider than the abdomen) under a black cone cap that ends in a bent
//              horn with an eyelet; lit, it glows red (the hanging one in the user's dark-room screenshot)
// Walklings cannot hold anything in one hand: every held prop is carried in both hands, one on each side of it
// (still 01: the radio held out in front, the bulb hugged at the belly; still 08: sheets held up over the head).
// Worn (WEARABLES), also from still 01: a tan belt with a buckle round the abdomen, the walkie clipped to it, and a
// backpack - a teal tube frame strapped to the thorax with a plain red gourd standing upright on it behind the head.
// Sizes in walkling units (head height 0.35).

export type PropMat = (color: string, roughness?: number, glow?: number) => THREE.Material;
type V3 = [number, number, number];

/** where a held prop goes: its origin in the upper-body frame (origin on top of the abdomen, +y up the body,
 * +z forward, +x the walkling's left) and its turn (Euler XYZ, deg) */
export interface Place {
  pos: V3;
  rot?: V3;
}

/** named holding spots: carry = held out in front (every pose's default), up = raised over the head, face = at the snout */
export type HoldSpot = 'carry' | 'up' | 'face';

interface PropDef {
  label: string;
  /** built round its own middle (+y up, +z away from the holder, +x the holder's left) */
  build: (m: PropMat) => THREE.Group;
  /** centre of the left hand ball in the prop's frame; the right hand takes the mirror image (-x) */
  grip: V3;
  at: {carry: Place; up: Place; face?: Place};
}

const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2));
const put = (g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, name = '') => {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.name = name;
  g.add(mesh);
  return mesh;
};
/** a disc / cylinder facing +z */
const facing = (geo: THREE.BufferGeometry) => geo.rotateX(Math.PI / 2);
/** how deep a hand ball sinks into what it holds: its centre sits this far off the surface */
const HAND = 0.068;

/** the walkie is drawn at 0.12 x 0.2 x 0.085 and shown this much bigger, as big as the radio (the user's call,
 * 2026-12-15): its front has the same area as the radio's 0.22 x 0.28, a little narrower and taller */
const WALKIE_K = 1.6;
const WALKIE = {W: 0.12 * WALKIE_K, H: 0.2 * WALKIE_K, D: 0.085 * WALKIE_K};

const walkie = (m: PropMat) => {
  const outer = new THREE.Group();
  const g = new THREE.Group();
  g.scale.setScalar(WALKIE_K);
  outer.add(g);
  const W = 0.12;
  const Hh = 0.2;
  const D = 0.085;
  const front = D / 2;
  put(g, box(W, Hh, D, 0.022), m('#e5b52c', 0.5), 0, 0, 0, 'walkieBody');
  // front: dark speaker panel low, round mic grille up left, buttons up right
  put(g, box(0.084, 0.08, 0.012, 0.006), m('#3a3b3d', 0.6), 0.004, -0.04, front, 'walkieSpeaker');
  put(g, facing(new THREE.CylinderGeometry(0.019, 0.019, 0.01, 24)), m('#4a4b4e', 0.6), -0.02, 0.048, front + 0.002);
  const dot = new THREE.SphereGeometry(0.0075, 12, 8);
  put(g, dot, m('#d23a2a', 0.4), 0.028, 0.066, front + 0.002);
  put(g, dot, m('#ff8a3a', 0.4, 0.8), 0.045, 0.058, front + 0.002);
  put(g, dot, m('#3a9a4a', 0.4), 0.028, 0.036, front + 0.002);
  put(g, dot, m('#3a6ad0', 0.4), 0.045, 0.03, front + 0.002);
  // orange push-to-talk on the side
  put(g, box(0.014, 0.075, 0.045, 0.006), m('#e8792a', 0.5), W / 2 + 0.004, 0.01, 0, 'walkiePTT');
  // stub antenna with a red tip, a small orange knob beside it
  put(g, new THREE.CylinderGeometry(0.012, 0.013, 0.085, 16), m('#3a3a3a', 0.6), -0.028, Hh / 2 + 0.042, -0.01);
  put(g, new THREE.CylinderGeometry(0.0135, 0.0135, 0.018, 16), m('#d4452f', 0.5), -0.028, Hh / 2 + 0.092, -0.01);
  put(g, box(0.022, 0.026, 0.022, 0.004), m('#e8792a', 0.5), 0.026, Hh / 2 + 0.012, -0.01);
  return outer;
};

const radio = (m: PropMat) => {
  const g = new THREE.Group();
  const W = 0.22;
  const Hh = 0.28;
  const D = 0.15;
  const front = D / 2;
  put(g, box(W, Hh, D, 0.026), m('#2f6b86', 0.55), 0, 0, 0, 'radioBody');
  // the lid seam: a slightly darker band near the top
  put(g, box(W + 0.004, 0.008, D + 0.004, 0.003), m('#24546a', 0.6), 0, Hh / 2 - 0.07, 0);
  // two grey arrow buttons on the front, top left; a knob below them
  const btn = box(0.04, 0.036, 0.02, 0.006);
  put(g, btn, m('#a3a8ab', 0.5), -W / 2 + 0.035, 0.085, front + 0.004);
  put(g, btn, m('#a3a8ab', 0.5), -W / 2 + 0.035, 0.04, front + 0.004);
  put(g, facing(new THREE.CylinderGeometry(0.022, 0.022, 0.016, 24)), m('#a3a8ab', 0.5), -W / 2 + 0.035, -0.075, front + 0.004);
  // screws in the corners
  const screw = new THREE.SphereGeometry(0.006, 10, 6);
  for (const [sx, sy] of [
    [1, 1],
    [1, -1],
    [-0.2, -1],
  ]) {
    put(g, screw, m('#24546a', 0.6), sx * (W / 2 - 0.018), sy * (Hh / 2 - 0.02) - (sy > 0 ? 0.07 : 0), front);
  }
  // telescopic antenna, back right
  put(g, new THREE.CylinderGeometry(0.018, 0.018, 0.022, 16), m('#7f8589', 0.5), 0.06, Hh / 2 + 0.008, -0.03);
  put(g, new THREE.CylinderGeometry(0.008, 0.01, 0.17, 12), m('#9aa0a4', 0.4), 0.06, Hh / 2 + 0.09, -0.03);
  put(g, new THREE.SphereGeometry(0.013, 12, 8), m('#9aa0a4', 0.4), 0.06, Hh / 2 + 0.178, -0.03);
  return g;
};

/** megaphone, after the user's red-room screenshot: a long orange body with a pistol grip under it, a white bell
 * with a dark rim, a pale mouth with a small dark driver in the throat. Origin = the middle of the body. */
const MEGA = {bodyR: 0.062, bodyL: 0.27, bellL: 0.32, mouthR: 0.18, gripR: 0.026, gripL: 0.1, gripZ: 0.03};

const megaphone = (m: PropMat) => {
  const g = new THREE.Group();
  const {bodyR, bodyL, bellL, mouthR, gripR, gripL, gripZ} = MEGA;
  const orange = m('#ee8a2e', 0.5);
  const white = m('#efeee9', 0.5);
  const back = -bodyL / 2;
  const front = bodyL / 2;
  // body: an orange tube, its back end rounded off, a slightly darker seam near the back
  put(g, facing(new THREE.CylinderGeometry(bodyR, bodyR, bodyL, 32)), orange, 0, 0, 0, 'megaphoneBody');
  put(g, new THREE.SphereGeometry(bodyR, 24, 12), orange, 0, 0, back).scale.set(1, 1, 0.45);
  put(g, facing(new THREE.CylinderGeometry(bodyR + 0.003, bodyR + 0.003, 0.01, 32)), m('#c96f22', 0.55), 0, 0, back + 0.05);
  // pistol grip hanging under the front half of the body, raked a little forward
  const grip = put(g, new THREE.CapsuleGeometry(gripR, gripL, 6, 16), orange, 0, -bodyR - gripL / 2, gripZ, 'megaphoneGrip');
  grip.rotation.x = THREE.MathUtils.degToRad(-12);
  // bell: a white cone flaring forward from the body, a dark rim, a pale mouth recessed a little, a dark driver block
  put(g, facing(new THREE.CylinderGeometry(mouthR, bodyR, bellL, 48, 1, true)), white, 0, 0, front + bellL / 2, 'megaphoneBell');
  put(g, new THREE.CircleGeometry(mouthR - 0.006, 48), m('#cfcfca', 0.6), 0, 0, front + bellL - 0.012);
  put(g, box(0.05, 0.03, 0.03, 0.006), m('#45464a', 0.6), 0, 0, front + bellL - 0.03, 'megaphoneDriver');
  put(g, new THREE.TorusGeometry(mouthR, 0.014, 10, 56), m('#36373a', 0.6), 0, 0, front + bellL, 'megaphoneRim');
  return g;
};

/** radius of the bulb's red ball */
const BULB_R = 0.3;

const bulbBuild = (on: boolean) => (m: PropMat) => {
  const g = new THREE.Group();
  const R = BULB_R;
  // the ball: lit, it glows; switched off it is a plain glossy red
  put(g, new THREE.SphereGeometry(R, 48, 32), on ? m('#e8321f', 0.35, 0.55) : m('#e4463a', 0.38), 0, 0, 0, 'bulbGlass');
  // the cap: a wide flat skirt on the crown rising into a narrow neck (a lathe profile, radius / height)
  const ink = m('#2b2f3a', 0.55);
  const yb = Math.sqrt(R * R - (0.52 * R) ** 2);
  const prof = [
    [0.52 * R + 0.004, yb - 0.006],
    [0.53 * R + 0.006, yb + 0.004],
    [0.5 * R, yb + 0.016],
    [0.3 * R, R + 0.03],
    [0.16 * R, R + 0.07],
    [0.11 * R, R + 0.11],
    [0.105 * R, R + 0.125],
    [0, R + 0.125],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  put(g, new THREE.LatheGeometry(prof, 40), ink, 0, 0, 0, 'bulbCap');
  // the horn: bends over to one side and ends in a flat tab with an eyelet through it
  const horn = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, R + 0.1, 0), new THREE.Vector3(0, R + 0.19, 0), new THREE.Vector3(0.045, R + 0.215, 0));
  put(g, new THREE.TubeGeometry(horn, 16, 0.026, 12), ink, 0, 0, 0, 'bulbHorn');
  const tab = put(g, new THREE.SphereGeometry(1, 20, 12), ink, 0.05, R + 0.214, 0);
  tab.scale.set(0.028, 0.024, 0.012);
  put(g, new THREE.CircleGeometry(0.008, 16), m('#0f1116', 0.8), 0.052, R + 0.214, 0.0125);
  if (on) {
    const light = new THREE.PointLight('#ff4a2c', 1.6, 3.2, 2);
    light.name = 'bulbLight';
    g.add(light);
  }
  return g;
};

// placements: each prop sits clear of the body with both hands on its sides, and within arm's reach (the arms bow
// rather than stretch) except up over the head, where the arms stretch as in the official cheering still
const bulbAt = {
  // hugged at the belly, the hands a little behind its middle (still 01)
  carry: {pos: [0, -0.15, 0.58] as V3},
  up: {pos: [0, 0.87, 0.14] as V3},
};
const bulbGrip = (): V3 => {
  const a = THREE.MathUtils.degToRad(112); // from the front
  return [Math.sin(a) * (BULB_R + HAND), -0.03, Math.cos(a) * (BULB_R + HAND)];
};

export const PROPS: Record<string, PropDef> = {
  walkie: {
    label: '对讲机',
    build: walkie,
    grip: [WALKIE.W / 2 + HAND, -0.03, 0],
    at: {
      carry: {pos: [0, 0.04, 0.34]},
      up: {pos: [0, 0.8, 0.12]},
      // up by the snout, a little to its left, the speaker turned to the face
      face: {pos: [0.16, 0.33, 0.46], rot: [0, 150, 0]},
    },
  },
  radio: {
    label: '电台',
    build: radio,
    grip: [0.11 + HAND, -0.03, 0],
    at: {carry: {pos: [0, -0.01, 0.35]}, up: {pos: [0, 0.78, 0.1]}},
  },
  megaphone: {
    label: '喇叭',
    build: megaphone,
    // both hands round the pistol grip under the body, so the orange body shows above them
    grip: [MEGA.gripR + HAND - 0.01, -MEGA.bodyR - MEGA.gripL / 2 - 0.01, MEGA.gripZ],
    at: {
      carry: {pos: [0, 0.12, 0.33]},
      up: {pos: [0, 0.84, 0.04], rot: [-15, 0, 0]},
      // the back of the body on the snout tip, the bell tipped up a little
      face: {pos: [0, 0.385, 0.4 + MEGA.bodyL / 2 + 0.01], rot: [-6, 0, 0]},
    },
  },
  bulb: {label: '灯泡', build: bulbBuild(false), grip: bulbGrip(), at: bulbAt},
  bulbon: {label: '灯泡（亮）', build: bulbBuild(true), grip: bulbGrip(), at: bulbAt},
};

export const PROP_LABELS: Record<string, string> = Object.fromEntries(Object.entries(PROPS).map(([k, v]) => [k, v.label]));

/** the prop a pose is made for: picking the pose puts it in the hands */
export const POSE_PROPS: Record<string, string> = {
  talk: 'walkie',
  shout: 'megaphone',
  holdup: 'bulbon',
  carry: 'radio',
  hug: 'bulb',
};

/** older scene files held props per hand ({L, R}); there is only ever one now, in both hands */
export const heldProp = (h: unknown): string | undefined => {
  if (typeof h === 'string') return h || undefined;
  if (h && typeof h === 'object') {
    const o = h as {L?: string; R?: string};
    return o.L || o.R || undefined;
  }
  return undefined;
};

// ---------------------------------------------------------------- worn

/** where the worn things go: the abdomen and upper-body groups of the walkling and their sizes */
export interface WearCtx {
  abdomen: THREE.Group;
  upper: THREE.Group;
  /** abdomen / thorax semi-axes; the abdomen is centred on its group's origin */
  aR: {x: number; y: number; z: number};
  tR: {x: number; y: number; z: number};
  thoraxC: THREE.Vector3;
}

interface WearDef {
  label: string;
  /** builds and attaches; returns what it added */
  build: (m: PropMat, c: WearCtx) => THREE.Object3D[];
}

/** the belt sits a little above the abdomen's equator */
const BELT_Y = 0.12;
const beltRing = (c: WearCtx) => {
  const y0 = c.aR.y * BELT_Y;
  const k = Math.sqrt(1 - BELT_Y * BELT_Y);
  return {y0, rx: c.aR.x * k, rz: c.aR.z * k};
};

const belt = (m: PropMat, c: WearCtx) => {
  const g = new THREE.Group();
  g.name = 'belt';
  const {y0, rx, rz} = beltRing(c);
  const h = 0.055;
  // the band follows the curve of the abdomen: a short cone, squashed to the abdomen's depth
  const r = (y: number) => c.aR.x * Math.sqrt(Math.max(0, 1 - (y / c.aR.y) ** 2)) + 0.008;
  const band = put(g, new THREE.CylinderGeometry(r(y0 + h / 2), r(y0 - h / 2), h, 64, 1), m('#b49d74', 0.7), 0, y0, 0, 'beltBand');
  band.scale.z = c.aR.z / c.aR.x;
  // buckle on the front, a little to its left
  const a = THREE.MathUtils.degToRad(28);
  const buckle = put(g, box(0.075, 0.064, 0.022, 0.006), m('#8b836f', 0.5), Math.sin(a) * (rx + 0.012), y0, Math.cos(a) * (rz + 0.012), 'beltBuckle');
  buckle.rotation.y = a;
  put(buckle, box(0.04, 0.036, 0.01, 0.003), m('#6d675a', 0.5), 0, 0, 0.009);
  c.abdomen.add(g);
  return [g];
};

const hipwalkie = (m: PropMat, c: WearCtx) => {
  const {y0, rx, rz} = beltRing(c);
  // clipped to the belt on its left side, a little forward, front facing out
  const a = THREE.MathUtils.degToRad(80);
  const g = walkie(m);
  g.name = 'hipwalkie';
  g.rotation.y = a;
  // the back of the walkie's body on the belt, clipped near its top so it hangs below the belt
  const n = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
  g.position.set(Math.sin(a) * rx, y0 - WALKIE.H / 2 + 0.05, Math.cos(a) * rz).addScaledVector(n, 0.02 + WALKIE.D / 2);
  c.abdomen.add(g);
  return [g];
};

/** a gourd: two balls of radius rb and rs, centres d apart, run together with a soft waist; along +y from the big end */
const gourdGeometry = (rb: number, rs: number, d: number) => {
  const circ = (u: number, c: number, r: number) => Math.sqrt(Math.max(0, r * r - (u - c) ** 2));
  // polynomial smooth max: only fills the waist (where the two profiles cross), the balls keep their size
  const k = 0.09;
  const smax = (a: number, b: number) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.max(a, b) + h * h * k * 0.25;
  };
  const len = rb + d + rs;
  const n = 72;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    const u = (i / n) * len;
    const r = i === 0 || i === n ? 0 : smax(circ(u, rb, rb), circ(u, rb + d, rs));
    pts.push(new THREE.Vector2(r, u - rb));
  }
  return new THREE.LatheGeometry(pts, 48);
};

const backpack = (m: PropMat, c: WearCtx) => {
  const g = new THREE.Group();
  g.name = 'backpack';
  const {tR, thoraxC: T} = c;
  const back = T.z - tR.z; // the back of the thorax
  // shoulder straps: loops round the thorax, a little in from each side
  const strap = m('#b49d74', 0.7);
  for (const s of [1, -1]) {
    const x = s * tR.x * 0.5;
    const k = Math.sqrt(1 - 0.25);
    const pts = [...Array(24)].map((_, i) => {
      const t = (i / 24) * Math.PI * 2;
      return new THREE.Vector3(x, T.y + Math.sin(t) * (tR.y * k + 0.008), T.z + Math.cos(t) * (tR.z * k + 0.008));
    });
    put(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 48, 0.009, 6, true), strap, 0, 0, 0, `packStrap${s > 0 ? 'L' : 'R'}`);
  }
  // frame: two teal rails up the back with rungs, hooked over the shoulders at the top, a shelf out behind at the bottom
  const z = back - 0.03;
  const frame = m('#3f8f9c', 0.45);
  const tube = 0.012;
  const y0 = T.y - 0.05;
  const y1 = T.y + 0.21;
  const xr = 0.085;
  const rail = (a: THREE.Vector3, b: THREE.Vector3, name = '') => {
    const geo = new THREE.CylinderGeometry(tube, tube, a.distanceTo(b), 12);
    const mesh = put(g, geo, frame, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, name);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    put(g, new THREE.SphereGeometry(tube, 10, 6), frame, b.x, b.y, b.z);
  };
  // the gourd: plain red, a bit bigger than the head; the shelf is just deep enough for its big end
  const rb = 0.19;
  const rs = 0.125;
  const shelf = 2 * rb + 0.045;
  for (const s of [1, -1]) {
    const x = s * xr;
    rail(new THREE.Vector3(x, y0, z), new THREE.Vector3(x, y1, z), 'packRail');
    // over the shoulder, forward onto the strap
    rail(new THREE.Vector3(x, y1, z), new THREE.Vector3(x, y1 + 0.01, z + 0.07));
    // the shelf the gourd sits on
    rail(new THREE.Vector3(x, y0, z), new THREE.Vector3(x, y0, z - shelf), 'packShelf');
    rail(new THREE.Vector3(x, y0, z - shelf), new THREE.Vector3(x, y0 + 0.07, z - shelf - 0.01));
  }
  const rung = new THREE.CylinderGeometry(tube * 0.9, tube * 0.9, 2 * xr, 12).rotateZ(Math.PI / 2);
  for (const y of [y0, y0 + 0.09, y0 + 0.18, y1]) put(g, rung, frame, 0, y, z);
  put(g, rung, frame, 0, y0, z - shelf);
  // the gourd stands upright on the shelf right behind the rails, big end down, the small end up behind the head
  put(g, gourdGeometry(rb, rs, 0.2), m('#b8282a', 0.8), 0, y0 + tube + rb, z - tube - rb - 0.012, 'packGourd');
  c.upper.add(g);
  return [g];
};

export const WEARABLES: Record<string, WearDef> = {
  belt: {label: '腰带', build: belt},
  hipwalkie: {label: '腰挂对讲机', build: hipwalkie},
  backpack: {label: '背包（葫芦）', build: backpack},
};

export const WEAR_LABELS: Record<string, string> = Object.fromEntries(Object.entries(WEARABLES).map(([k, v]) => [k, v.label]));
