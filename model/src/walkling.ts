import * as THREE from 'three';
import {heldProp, PROPS, WEARABLES, type HoldSpot, type PropMat} from './props';

/**
 * Parametric model of the Big Walk ant ("Walkling"), built from primitives only.
 *
 * Anatomy, read off the official screenshots:
 *  - three stacked segments: an egg-shaped head, a small thorax ball, a big abdomen ball; no neck
 *  - the head has a short rounded nozzle snout in front and one flat white eye with a black pupil on each side
 *  - no mouth, no antennae, two arms and two legs (not six)
 *  - limbs are smooth rubber hoses without joints; arms leave the thorax and end in a ball hand,
 *    legs leave the bottom of the abdomen and end in a bean-shaped foot
 *  - every segment is one flat colour; arms take the thorax colour, legs the abdomen colour, snout the head colour
 *  - soft matte plastic, no texture, no outline
 *
 * Units are metres, y up, the figure faces +z, its left is +x. The origin is on the ground under the abdomen.
 * Limbs are cubic Bezier tubes whose handles are solved so the arc length stays equal to the limb length:
 * bringing a hand closer makes the hose bow instead of shrinking.
 */

export type Vec = [number, number, number];

export interface WalklingColors {
  head: string;
  thorax: string;
  abdomen: string;
  eye: string;
  pupil: string;
}

export interface WalklingShape {
  /** head ellipsoid: front-back length, side-to-side width, height */
  headLen: number;
  headWidth: number;
  headHeight: number;
  /** how far the head sinks into the thorax */
  headSink: number;
  /** head centre forward of the thorax centre */
  headFwd: number;
  /** snout: radius, how far it sticks out of the head, pitch (deg, + = down), height on the face (-1..1 of head radius) */
  snoutRadius: number;
  snoutOut: number;
  snoutPitch: number;
  snoutY: number;
  /** vertical squash of the snout (1 = round section) */
  snoutFlat: number;
  /** eye: white half-height on the surface, pupil size as a fraction of the white, azimuth from the snout (deg), elevation (deg) */
  eyeRadius: number;
  pupilScale: number;
  eyeAz: number;
  eyeEl: number;
  /** eye white width along the head / height (the official stills read about 1.15) */
  eyeAspect: number;
  /** pupil shift towards the snout, as a fraction of the free white */
  pupilFwd: number;
  /** how far the eye disc bulges out of the head */
  eyeBulge: number;
  thoraxWidth: number;
  thoraxHeight: number;
  thoraxDepth: number;
  thoraxSink: number;
  thoraxFwd: number;
  abdomenWidth: number;
  abdomenHeight: number;
  abdomenDepth: number;
  limbRadius: number;
  armLen: number;
  legLen: number;
  handRadius: number;
  footLen: number;
  footWidth: number;
  footHeight: number;
  /** leg roots on the abdomen: sideways spread and forward offset (fractions of the abdomen radius) */
  hipSpread: number;
  hipFwd: number;
  /** arm roots on the thorax: height (-1..1) and forward offset (fractions of the thorax radius) */
  shoulderY: number;
  shoulderFwd: number;
}

export interface ArmPose {
  /** hand position relative to the shoulder, in arm lengths, upper-body frame (+x = outwards for both arms) */
  tip: Vec;
  /** hose direction where it enters the hand (+x = outwards) */
  dir: Vec;
  /** hose length as a multiple of armLen: the arms are stretchy and get longer when reaching (default 1) */
  stretch?: number;
  /** the forearm comes into the hand straight along dir (raised / pointing arms); default: one round arc */
  aim?: boolean;
}

export interface LegPose {
  /** foot attach point relative to the hip, in leg lengths (+x = outwards) */
  tip: Vec;
  /** hose direction where it enters the foot */
  dir: Vec;
  /** foot yaw (deg, + = toes outwards) and pitch (deg, + = toes up) */
  footYaw: number;
  footPitch: number;
  /** the shin comes into the foot straight along dir (knees up when sitting); default: one round arc */
  aim?: boolean;
}

export interface WalklingPose {
  /** height of the abdomen bottom; null = standing, height found from the lowest foot */
  seat: number | null;
  /** tilt of the abdomen (deg, + = top forward) */
  abdomenPitch: number;
  /** sideways tilt of the abdomen (deg, + = top to its left); the legs follow it, the upper body does not */
  abdomenRoll?: number;
  /** lift the whole figure off its floor (jumps) */
  hop?: number;
  /** upper body (thorax + head) lean forward and twist (deg) */
  lean: number;
  twist: number;
  /** whole upper body sideways tilt (deg, + = to its left) */
  tilt: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  armL: ArmPose;
  armR: ArmPose;
  legL: LegPose;
  legR: LegPose;
  /** where a held prop goes (props.ts: carry = in front, up = over the head, face = at the snout); default carry.
   * Holding one, both hands go onto it and the arm poses are not used. */
  holdAt?: HoldSpot;
  /** -1 = mirrored: the holding spot flipped to the other side */
  holdSide?: number;
}

/** the same pose with left and right swapped (limb tips already use +x = outward on both sides) */
export function mirrorPose(p: WalklingPose): WalklingPose {
  return {
    ...p,
    abdomenRoll: -(p.abdomenRoll ?? 0),
    twist: -p.twist,
    tilt: -p.tilt,
    headYaw: -p.headYaw,
    headRoll: -p.headRoll,
    armL: p.armR,
    armR: p.armL,
    legL: p.legR,
    legR: p.legL,
    holdSide: -(p.holdSide ?? 1),
  };
}

/**
 * Defaults measured on the official 2560x1440 stills (head height H = 1): eye white diameter 0.48-0.58,
 * pupil 0.6 of the white, eye on the side of the head (~95 deg from the snout, a little below the middle),
 * eye white 1.15x wider than tall, head length ~1.1, snout diameter ~0.31 and ~0.47 long, thorax width ~0.84,
 * abdomen width ~1.43. Limbs ~0.18 thick; arms ~1.54 at rest (stretch past 2 when reaching), legs ~1.49;
 * hand ball ~0.47 across; foot a bean ~0.77 long and ~0.27 tall.
 */
export const DEFAULT_SHAPE: WalklingShape = {
  headLen: 0.39,
  headWidth: 0.35,
  headHeight: 0.35,
  headSink: 0,
  headFwd: 0.02,
  snoutRadius: 0.054,
  snoutOut: 0.165,
  snoutPitch: 4,
  snoutY: -0.04,
  snoutFlat: 0.9,
  eyeRadius: 0.088,
  pupilScale: 0.56,
  eyeAz: 95,
  eyeEl: -5,
  eyeAspect: 1.15,
  pupilFwd: 0,
  eyeBulge: 0.002,
  thoraxWidth: 0.295,
  thoraxHeight: 0.25,
  thoraxDepth: 0.285,
  thoraxSink: 0.03,
  thoraxFwd: 0.02,
  abdomenWidth: 0.5,
  abdomenHeight: 0.45,
  abdomenDepth: 0.52,
  limbRadius: 0.032,
  armLen: 0.54,
  legLen: 0.52,
  handRadius: 0.082,
  footLen: 0.27,
  footWidth: 0.13,
  footHeight: 0.095,
  hipSpread: 0.32,
  hipFwd: 0.12,
  shoulderY: -0.15,
  shoulderFwd: 0.05,
};

export type Palette = Omit<WalklingColors, 'eye' | 'pupil'>;

/**
 * The cast: the five walklings the PV is made with, the only ones the compose page offers. Picked by the user from two
 * screenshots (2026-12-15): a dim red room (megaphone on a chair, one sitting, two stacked) and a white fog (four
 * walking). Each colour is the segment's base colour, read across both shots: the room light pushes everything to red
 * and dark, the fog washes it out to white. Arms take the thorax colour, legs the abdomen colour.
 */
export const CAST: Record<string, Palette> = {
  // stood on the chair with the megaphone, a blue box on its back frame
  蓝头紫胸红肚: {head: '#2f4282', thorax: '#4e2236', abdomen: '#821b28'},
  // sitting on the floor, binoculars on its back frame
  红头粉胸红肚: {head: '#bd3f22', thorax: '#d99f94', abdomen: '#cf2f29'},
  // on top of the stack, walkie by its head
  黑头粉身: {head: '#2d2d2b', thorax: '#dba8aa', abdomen: '#dba8aa'},
  // the bottom of the stack, sitting cross-legged, walkie on its belt
  红头棕身: {head: '#c4231f', thorax: '#633521', abdomen: '#633521'},
  // the near one in the fog
  黄头灰胸蓝肚: {head: '#ddb63f', thorax: '#89857d', abdomen: '#3e6aab'},
};

/** colour sets seen in the official screenshots (older scenes and the model viewer still use these) */
export const PALETTES: Record<string, Palette> = {
  'orange / blue / sage': {head: '#d4561f', thorax: '#1f3a8a', abdomen: '#c5d29b'},
  'blue / red / yellow': {head: '#4d79b7', thorax: '#c23b1c', abdomen: '#e0a53c'},
  'green / red / black': {head: '#2f9558', thorax: '#c43b1d', abdomen: '#262626'},
  'yellow / grey / crimson': {head: '#e3a43f', thorax: '#7c7c80', abdomen: '#a1182b'},
  'maroon / mustard / blue': {head: '#8c1c3b', thorax: '#d6a52b', abdomen: '#3d6cb3'},
  'orange / black / grey': {head: '#cf521e', thorax: '#2f2f2f', abdomen: '#8a8984'},
  'blue / brown / navy': {head: '#3f6fb5', thorax: '#6a3d20', abdomen: '#2a4c9b'},
  'cocoa (sunset beach)': {head: '#4a2716', thorax: '#4a2716', abdomen: '#4a2716'},
};

export const DEFAULT_COLORS: WalklingColors = {...PALETTES['orange / blue / sage'], eye: '#f6f4ee', pupil: '#0c0c0c'};

/** a palette by name: the cast first, then the older sets; unknown names get the first of the cast */
export const paletteOf = (name: string): Palette => CAST[name] ?? PALETTES[name] ?? Object.values(CAST)[0];

const arm = (tip: Vec, dir: Vec, stretch = 1, aim = false): ArmPose => ({tip, dir, stretch, aim});
const leg = (tip: Vec, dir: Vec, footYaw = 8, footPitch = 0, aim = false): LegPose => ({tip, dir, footYaw, footPitch, aim});

const BASE: WalklingPose = {
  seat: null,
  abdomenPitch: 0,
  lean: 0,
  twist: 0,
  tilt: 0,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  // arms leave the thorax sideways and arc down; the hands hang out beside the middle of the abdomen
  armL: arm([0.52, -0.67, 0.08], [0.3, -1, 0.1]),
  armR: arm([0.52, -0.67, 0.08], [0.3, -1, 0.1]),
  // legs nearly straight under the abdomen
  legL: leg([0.08, -0.97, 0.04], [0, -1, 0.04]),
  legR: leg([0.08, -0.97, 0.04], [0, -1, 0.04]),
};

const clonePose = (p: WalklingPose): WalklingPose => JSON.parse(JSON.stringify(p));

/** walk cycle, phase 0..1 (0 = left foot forward) */
export const walkPose = (phase: number, stride = 0.32): WalklingPose => {
  const p = clonePose(BASE);
  const a = phase * Math.PI * 2;
  const swing = (s: number) => Math.cos(a + (s > 0 ? 0 : Math.PI));
  const lift = (s: number) => Math.max(0, Math.sin(a + (s > 0 ? 0 : Math.PI))) * 0.16;
  for (const s of [1, -1]) {
    const l = s > 0 ? p.legL : p.legR;
    l.tip = [0.08, -0.94 + lift(s), swing(s) * stride];
    l.dir = [0, -1, swing(s) * 0.25];
    l.footPitch = lift(s) * 60 - swing(s) * 6;
    const ar = s > 0 ? p.armL : p.armR;
    ar.tip = [0.5, -0.68, -swing(s) * stride * 0.8 + 0.08];
    ar.dir = [0.3, -1, -swing(s) * 0.5];
  }
  p.lean = 6;
  p.twist = Math.cos(a) * 4;
  p.tilt = Math.sin(a) * 2;
  p.headPitch = -3;
  return p;
};

/** Exactly one hand gesture on a seated lower body. The idle arm retains its sit pose. */
function seatedGesture(name: string): WalklingPose {
  const p = POSES.sit();
  const g = POSES[name]();
  if (['wave', 'cheer', 'point_left', 'point_both'].includes(name)) p.armL = g.armL;
  if (['wave_right', 'cheer', 'point', 'point_both'].includes(name)) p.armR = g.armR;
  p.headYaw = g.headYaw;
  p.headRoll = g.headRoll;
  p.headPitch += g.headPitch;
  p.lean += g.lean;
  return p;
}
export const HAND_GESTURES = ['wave', 'wave_right', 'cheer', 'point', 'point_left', 'point_both'] as const;
export const isHandGesture = (name: string) => HAND_GESTURES.some(g => name === g || name === 'sit_' + g);

export const POSES: Record<string, () => WalklingPose> = {
  stand: () => clonePose(BASE),
  cheer: () => {
    const p = clonePose(BASE);
    // the U of the official still: out sideways, then straight up, hands above the head (arms stretched)
    p.armL = arm([0.4, 1.0, -0.15], [-0.22, 1, -0.05], 1.42, true);
    p.armR = arm([0.4, 1.0, -0.15], [-0.22, 1, -0.05], 1.42, true);
    p.headPitch = -8;
    p.holdAt = 'up';
    return p;
  },
  wave: () => {
    const p = clonePose(BASE);
    p.armL = arm([0.52, 0.86, 0.12], [-0.08, 1, 0.08], 1.4, true);
    p.headYaw = 12;
    p.headRoll = -6;
    return p;
  },
  point: () => {
    const p = clonePose(BASE);
    p.armR = arm([0.2, 0.32, 1.1], [0.05, 0.12, 1], 1.4, true);
    p.lean = 8;
    p.headPitch = 4;
    return p;
  },
  wave_right: () => mirrorPose(POSES.wave()),
  point_left: () => mirrorPose(POSES.point()),
  point_both: () => {
    const p = POSES.point();
    p.armL = {...p.armR, tip: [...p.armR.tip], dir: [...p.armR.dir]};
    return p;
  },
  /** sitting on the ground, legs forward (the bridge-edge pose of the official stills) */
  sit: () => {
    const p = clonePose(BASE);
    p.seat = 0;
    p.abdomenPitch = -10;
    p.lean = 4;
    p.armL = arm([0.5, -0.86, 0.3], [0.3, -1, 0.2], 1.2);
    p.armR = arm([0.5, -0.86, 0.3], [0.3, -1, 0.2], 1.2);
    p.legL = leg([0.26, 0.02, 0.88], [0.1, -0.35, 1], 14, 75, true);
    p.legR = leg([0.26, 0.02, 0.88], [0.1, -0.35, 1], 14, 75, true);
    p.headPitch = 6;
    return p;
  },
  sit_wave: () => seatedGesture('wave'),
  sit_wave_right: () => seatedGesture('wave_right'),
  sit_cheer: () => seatedGesture('cheer'),
  sit_point: () => seatedGesture('point'),
  sit_point_left: () => seatedGesture('point_left'),
  sit_point_both: () => seatedGesture('point_both'),
  walk: () => walkPose(0.15),

  // ---- livelier poses. Limbs keep their length (stretch 1, every tip within one limb length): the energy comes
  // from the body - a clear line of action, weight thrown onto one leg, hips and shoulders tilted against each
  // other, bent knees, a twisted torso, the head thrown back or cocked, a foot (or both) off the ground.

  /** jump for joy: airborne, body arched back, arms straight up in a V, both knees tucked */
  leap: () => {
    const p = clonePose(BASE);
    p.hop = 0.28;
    p.abdomenPitch = -14;
    p.lean = -12;
    p.armL = arm([0.55, 0.8, 0.05], [0.5, 1, 0], 1, true);
    p.armR = arm([0.55, 0.8, 0.05], [0.5, 1, 0], 1, true);
    p.legL = leg([0.12, -0.5, 0.3], [0, -1, 0.3], 15, 10);
    p.legR = leg([0.08, -0.45, -0.4], [0, -0.3, -1], 10, -60, true);
    p.headPitch = -22;
    p.headRoll = 8;
    p.holdAt = 'up';
    return p;
  },
  /** sprint: the whole body pitched forward, shoulders counter-twisted, front knee up, back leg pushing off */
  run: () => {
    const p = clonePose(BASE);
    p.hop = 0.08;
    p.abdomenPitch = 18;
    p.lean = 24;
    p.twist = -14;
    p.tilt = 4;
    p.legL = leg([0.1, -0.4, 0.45], [0, -1, 0.2], 8, 10);
    p.legR = leg([0.06, -0.7, -0.6], [0, -0.45, -1], 8, -55, true);
    p.armL = arm([0.3, -0.6, -0.65], [0.1, -0.2, -1], 1);
    p.armR = arm([0.12, 0.3, 0.62], [-0.1, 1, 0.4], 1);
    p.headPitch = -20;
    p.headRoll = -4;
    return p;
  },
  /** big wave: weight on one leg, hips and shoulders tipped away from the waving arm, that side's foot kicked out */
  hail: () => {
    const p = clonePose(BASE);
    p.abdomenRoll = -12;
    p.tilt = -14;
    p.armL = arm([0.72, 0.66, 0.12], [0.45, 1, 0.1], 1, true);
    p.armR = arm([0.6, -0.55, 0.25], [0.5, -1, 0.3], 1);
    p.legL = leg([0.5, -0.72, 0.1], [0.6, -1, 0], 35, 25);
    p.legR = leg([0.02, -0.98, 0.04], [0, -1, 0.04], 8, 0);
    p.headYaw = 15;
    p.headRoll = 16;
    p.headPitch = -8;
    return p;
  },
  /** "over there!": a deep lunge, pointing shoulder twisted forward, the other arm swung back */
  lookthere: () => {
    const p = clonePose(BASE);
    p.abdomenPitch = 14;
    p.lean = 28;
    p.twist = 15;
    p.armR = arm([0.1, 0.55, 0.8], [0, 0.5, 1], 1, true);
    p.armL = arm([0.45, -0.55, -0.65], [0.3, -0.2, -1], 1, true);
    p.legR = leg([0.12, -0.6, 0.52], [0, -1, 0.3], 8, 0);
    p.legL = leg([0.08, -0.82, -0.55], [0, -0.75, -0.65], 8, -25, true);
    p.headYaw = -8;
    p.headPitch = -12;
    return p;
  },
  /** lounging: sat back on its hands, legs kicked up, head thrown back laughing */
  lounge: () => {
    const p = clonePose(BASE);
    p.seat = 0;
    p.abdomenPitch = -26;
    p.lean = -16;
    p.armL = arm([0.32, -0.85, -0.38], [0.15, -1, -0.3], 1);
    p.armR = arm([0.32, -0.85, -0.38], [0.15, -1, -0.3], 1);
    p.legL = leg([0.35, 0.72, 0.55], [0.3, 0.8, 0.6], 25, 20, true);
    p.legR = leg([0.35, 0.72, 0.55], [0.3, 0.8, 0.6], 25, 20, true);
    p.headPitch = -22;
    p.headRoll = 10;
    return p;
  },
  /** hands on hips, elbows out, belly and chest pushed out, feet planted wide, chin up */
  akimbo: () => {
    const p = clonePose(BASE);
    p.abdomenPitch = -6;
    p.lean = -10;
    p.armL = arm([0.24, -0.38, 0.02], [-1, -0.25, 0], 1);
    p.armR = arm([0.24, -0.38, 0.02], [-1, -0.25, 0], 1);
    p.legL = leg([0.3, -0.93, 0.04], [0.15, -1, 0.04], 28, 0);
    p.legR = leg([0.3, -0.93, 0.04], [0.15, -1, 0.04], 28, 0);
    p.headPitch = -15;
    p.headRoll = 8;
    return p;
  },
  /** a little dance: hips swung one way, shoulders the other, one hand curled up by the head, one knee up */
  dance: () => {
    const p = clonePose(BASE);
    p.abdomenRoll = 14;
    p.tilt = -20;
    p.twist = 18;
    p.armL = arm([-0.05, 0.8, 0.15], [-1, 0.2, 0], 1);
    p.armR = arm([0.7, -0.4, 0.25], [0.8, -0.4, 0.2], 1);
    p.legL = leg([0.22, -0.45, 0.25], [0.25, -1, 0.15], 20, 25);
    p.headYaw = 15;
    p.headRoll = -18;
    p.headPitch = -8;
    return p;
  },
  /** sitting and cheering: the sit pose leaning back, both arms up in the leap's V */
  sitcheer: () => {
    const p = POSES.sit();
    const up = POSES.leap();
    p.armL = up.armL;
    p.armR = up.armR;
    p.lean = -10;
    p.headPitch = -18;
    p.headRoll = 6;
    p.holdAt = 'up';
    return p;
  },
  /** peering into the distance: a hand shading the eyes, leaning far forward onto one leg, the other lifted back */
  peer: () => {
    const p = clonePose(BASE);
    p.lean = 22;
    p.abdomenPitch = 8;
    p.armL = arm([-0.12, 0.72, 0.42], [-1, 0.1, 0.1], 1);
    p.armR = arm([0.45, -0.55, -0.2], [0.3, -1, -0.2], 1);
    p.legR = leg([0.06, -0.85, -0.35], [0, -0.6, -0.8], 8, -30, true);
    p.headPitch = -14;
    p.headYaw = -8;
    return p;
  },

  // ---- poses made for a prop (props.ts POSE_PROPS puts it in the hands when the pose is picked). Walklings hold
  // everything in both hands, so with a prop the arms reach for its sides; the arms below are the same hold with
  // empty hands.

  /** on the walkie-talkie: held up by the snout in both hands, head cocked to it, weight on one leg */
  talk: () => {
    const p = clonePose(BASE);
    p.abdomenRoll = -6;
    p.tilt = 6;
    p.armL = arm([0.14, 0.49, 0.75], [-0.6, 0.2, 1], 1);
    p.armR = arm([-0.23, 0.49, 0.78], [-0.6, 0.2, 1], 1);
    p.legL = leg([0.32, -0.9, 0.08], [0.2, -1, 0.05], 25, 0);
    p.legR = leg([0.04, -0.98, 0.0], [0, -1, 0], 8, 0);
    p.headRoll = 12;
    p.headPitch = 4;
    p.holdAt = 'face';
    return p;
  },
  /** through the megaphone: both hands on it at the snout, chest out, leaning back, feet planted wide */
  shout: () => {
    const p = clonePose(BASE);
    p.abdomenPitch = -8;
    p.lean = -8;
    p.armL = arm([-0.05, 0.57, 0.76], [-0.5, 0.2, 1], 1);
    p.armR = arm([-0.05, 0.57, 0.76], [-0.5, 0.2, 1], 1);
    p.legL = leg([0.3, -0.9, 0.12], [0.15, -1, 0.05], 25, 0);
    p.legR = leg([0.28, -0.92, -0.1], [0.15, -1, -0.05], 20, 0);
    p.holdAt = 'face';
    return p;
  },
  /** the lamp held high over the head in both hands, leaning back to look up at it, one foot kicked out */
  holdup: () => {
    const p = clonePose(BASE);
    p.abdomenRoll = 6;
    p.tilt = -6;
    p.lean = -6;
    p.armL = arm([0.36, 1.3, 0.08], [-0.4, 1, 0], 1.45);
    p.armR = arm([0.36, 1.3, 0.08], [-0.4, 1, 0], 1.45);
    p.legL = leg([0.06, -0.98, 0.02], [0, -1, 0], 8, 0);
    p.legR = leg([0.42, -0.82, 0.1], [0.4, -1, 0], 30, 15);
    p.headPitch = -20;
    p.headRoll = -4;
    p.holdAt = 'up';
    return p;
  },
  /** carrying the big radio out in front in both hands, leaning back a little under its weight */
  carry: () => {
    const p = clonePose(BASE);
    p.abdomenPitch = -10;
    p.lean = -4;
    p.armL = arm([0.05, -0.22, 0.6], [-0.5, 0, 1], 1);
    p.armR = arm([0.05, -0.22, 0.6], [-0.5, 0, 1], 1);
    p.legL = leg([0.2, -0.95, 0.06], [0.1, -1, 0.05], 20, 0);
    p.legR = leg([0.2, -0.95, 0.06], [0.1, -1, 0.05], 20, 0);
    p.headPitch = 6;
    return p;
  },
  /** hugging the big bulb at the belly (still 01): leaning back against its weight, knees bent, feet wide */
  hug: () => {
    const p = clonePose(BASE);
    p.abdomenPitch = -12;
    p.lean = -10;
    p.armL = arm([0.36, -0.38, 0.8], [-0.6, 0, 1], 1);
    p.armR = arm([0.36, -0.38, 0.8], [-0.6, 0, 1], 1);
    p.legL = leg([0.28, -0.9, 0.1], [0.2, -1, 0.15], 25, 5);
    p.legR = leg([0.26, -0.92, -0.06], [0.15, -1, 0], 20, 0);
    p.headPitch = 10;
    p.headRoll = 4;
    return p;
  },
};

// ---------------------------------------------------------------- geometry helpers

const V = (v: Vec) => new THREE.Vector3(...v);

/** point on an ellipsoid surface (semi-axes a,b,c) in direction d, and the outward normal there */
const onEllipsoid = (d: THREE.Vector3, a: number, b: number, c: number) => {
  const n = d.clone().normalize();
  const k = 1 / Math.sqrt((n.x / a) ** 2 + (n.y / b) ** 2 + (n.z / c) ** 2);
  const p = n.multiplyScalar(k);
  const normal = new THREE.Vector3(p.x / (a * a), p.y / (b * b), p.z / (c * c)).normalize();
  return {p, normal};
};

/** one circular arc from p0 to q, optionally followed by a straight piece leaving q along its end tangent */
class HoseCurve extends THREE.Curve<THREE.Vector3> {
  private e1: THREE.Vector3;
  private e2: THREE.Vector3;
  private R = 0;
  private arcLen: number;
  constructor(
    private p0: THREE.Vector3,
    private q: THREE.Vector3,
    /** unit, across the chord: the side the arc bows to */
    e2: THREE.Vector3,
    /** half the turning angle of the arc (0 = straight) */
    private x: number,
    private tailLen = 0,
  ) {
    super();
    const chord = q.clone().sub(p0);
    const c = chord.length();
    this.e1 = c > 1e-9 ? chord.divideScalar(c) : new THREE.Vector3(0, 1, 0);
    this.e2 = e2.clone();
    if (x > 1e-4) {
      this.R = c / (2 * Math.sin(x));
      this.arcLen = 2 * x * this.R;
    } else this.arcLen = c;
  }
  /** direction at q: the chord turned by x away from the bow side */
  get endDir() {
    return this.e1.clone().multiplyScalar(Math.cos(this.x)).addScaledVector(this.e2, -Math.sin(this.x));
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const s = t * (this.arcLen + this.tailLen);
    if (s > this.arcLen) return target.copy(this.q).addScaledVector(this.endDir, s - this.arcLen);
    const u = this.arcLen > 0 ? s / this.arcLen : 0;
    if (this.R === 0) return target.copy(this.p0).lerp(this.q, u);
    const phi = -this.x + 2 * this.x * u;
    return target
      .copy(this.p0)
      .add(this.q)
      .multiplyScalar(0.5)
      .addScaledVector(this.e2, -this.R * Math.cos(this.x))
      .addScaledVector(this.e1, this.R * Math.sin(phi))
      .addScaledVector(this.e2, this.R * Math.cos(phi));
  }
}

/** half-angle x of an arc whose chord / length = k, i.e. sin(x) / x = k; capped short of a full loop */
const arcHalfAngle = (k: number) => {
  let lo = 0;
  let hi = Math.PI * 0.92;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (Math.sin(m) / m > k) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
};

/** the arc from p0 to q that arrives at q heading along t3 (unit); returns its bow side, half-angle and length */
const arcInto = (p0: THREE.Vector3, q: THREE.Vector3, t3: THREE.Vector3) => {
  const chord = q.clone().sub(p0);
  const c = chord.length();
  const e1 = chord.clone().divideScalar(Math.max(c, 1e-9));
  const x = Math.min(Math.acos(THREE.MathUtils.clamp(e1.dot(t3), -1, 1)), Math.PI * 0.92);
  const e2 = t3.clone().addScaledVector(e1, -e1.dot(t3)).negate();
  if (e2.lengthSq() < 1e-10 || x < 1e-4) return {e2: new THREE.Vector3(0, 0, 1), x: 0, len: c};
  e2.normalize();
  return {e2, x, len: (2 * x * c) / (2 * Math.sin(x))};
};

/**
 * Rubber hose from p0 to p3 with length L. No corners anywhere:
 *  - default: one circular arc (constant curvature, the rubber-hose cartoon line), bowing towards d0 - d3 (+ hint)
 *    taken across the chord; d0/d3 only choose the side.
 *  - aim: the hose ends heading along d3 - a straight forearm along d3 into the hand, joined smoothly to one arc
 *    from p0 (raised arms, pointing). Falls back to the plain arc if the hose is too short to arrive along d3.
 * If the ends are further apart than L the hose is pulled straight.
 */
const hose = (
  p0: THREE.Vector3,
  d0: THREE.Vector3,
  p3: THREE.Vector3,
  d3: THREE.Vector3,
  L: number,
  opts: {hint?: THREE.Vector3; aim?: boolean} = {},
): THREE.Curve<THREE.Vector3> => {
  const chord = p3.clone().sub(p0);
  const c = chord.length();
  if (c >= L * 0.999 || c < 1e-6) return new HoseCurve(p0.clone(), p3.clone(), new THREE.Vector3(0, 0, 1), 0);
  if (opts.aim) {
    const t3 = d3.clone().normalize();
    const total = (t: number) => arcInto(p0, p3.clone().addScaledVector(t3, -t), t3).len + t;
    if (total(0) <= L) {
      let lo = 0;
      let hi = L;
      for (let i = 0; i < 40; i++) {
        const m = (lo + hi) / 2;
        if (total(m) < L) lo = m;
        else hi = m;
      }
      const t = (lo + hi) / 2;
      const q = p3.clone().addScaledVector(t3, -t);
      const {e2, x} = arcInto(p0, q, t3);
      return new HoseCurve(p0.clone(), q, e2, x, t);
    }
  }
  const e1 = chord.clone().divideScalar(c);
  const across = (v: THREE.Vector3) => v.addScaledVector(e1, -v.dot(e1));
  let e2 = across(d0.clone().normalize().sub(d3.clone().normalize()).add(opts.hint ?? new THREE.Vector3()));
  if (e2.lengthSq() < 1e-6) e2 = across(new THREE.Vector3(0, 0, 1));
  if (e2.lengthSq() < 1e-6) e2 = across(new THREE.Vector3(1, 0, 0));
  return new HoseCurve(p0.clone(), p3.clone(), e2.normalize(), arcHalfAngle(c / L));
};

// ---------------------------------------------------------------- the model

export interface WalklingParams {
  shape: WalklingShape;
  colors: WalklingColors;
  pose: WalklingPose;
  /** roughness of the body plastic */
  roughness: number;
  /** stylised flat look: every part one unlit solid colour, no shading, no shadows cast or received */
  flat: boolean;
  /** the prop held, in both hands (a key of PROPS in props.ts); the old per-hand {L, R} form is still read */
  hold?: string | {L?: string; R?: string};
  /** things worn (keys of WEARABLES in props.ts) */
  wear?: string[];
}

export const defaultParams = (): WalklingParams => ({
  shape: {...DEFAULT_SHAPE},
  colors: {...DEFAULT_COLORS},
  pose: POSES.stand(),
  roughness: 0.62,
  flat: false,
});

export class Walkling {
  readonly group = new THREE.Group();
  params: WalklingParams;
  private mats = new Map<string, THREE.Material>();
  /** geometries of the last build, disposed on rebuild (shared unit geometries are kept) */
  private owned: THREE.BufferGeometry[] = [];
  private static sphere = new THREE.SphereGeometry(1, 48, 32);

  constructor(params: Partial<WalklingParams> = {}) {
    this.params = {...defaultParams(), ...params};
    this.group.name = 'Walkling';
    this.build();
  }

  set(params: Partial<WalklingParams>) {
    this.params = {...this.params, ...params};
    this.build();
  }

  dispose() {
    this.clear();
    this.mats.forEach((m) => m.dispose());
    this.mats.clear();
  }

  /** glow: self-lit share of the colour (the eye whites stay paper-white in the stills, even in shade) */
  private mat(color: string, roughness: number, glow = 0) {
    const flat = this.params.flat;
    const key = `${flat ? 'flat' : 'lit'}|${color}|${roughness}|${glow}`;
    let m = this.mats.get(key);
    if (!m) {
      // flat: the exact palette colour on screen (no tone mapping), like a cel fill
      m = flat
        ? new THREE.MeshBasicMaterial({color, toneMapped: false})
        : new THREE.MeshStandardMaterial({color, roughness, metalness: 0, emissive: glow ? color : '#000000', emissiveIntensity: glow});
      this.mats.set(key, m);
    }
    return m;
  }

  private clear() {
    this.group.clear();
    this.owned.forEach((g) => g.dispose());
    this.owned = [];
  }

  private mesh(name: string, geo: THREE.BufferGeometry, mat: THREE.Material, owned = false) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = !this.params.flat;
    m.receiveShadow = !this.params.flat;
    if (owned) this.owned.push(geo);
    return m;
  }

  private ellipsoid(name: string, rx: number, ry: number, rz: number, mat: THREE.Material) {
    const m = this.mesh(name, Walkling.sphere, mat);
    m.scale.set(rx, ry, rz);
    return m;
  }

  private propMat: PropMat = (color, roughness = 0.5, glow = 0) => this.mat(color, roughness, glow);

  /** prop / worn meshes: shadows like the body, geometry freed on rebuild */
  private adopt(o: THREE.Object3D) {
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = !this.params.flat;
      m.receiveShadow = !this.params.flat;
      this.owned.push(m.geometry);
    });
  }

  /**
   * the held prop, put where the pose holds it (P.holdAt, flipped by P.holdSide) in the upper-body frame.
   * Returns where the two hand balls go: one on each side of it, the left hand on the side further to the left.
   */
  private holdProp(upper: THREE.Group, key: string, P: WalklingPose) {
    const deg = THREE.MathUtils.degToRad;
    const def = PROPS[key];
    const place = def.at[P.holdAt ?? 'carry'] ?? def.at.carry;
    const s = P.holdSide ?? 1;
    const holder = new THREE.Group();
    holder.name = 'held';
    holder.position.set(s * place.pos[0], place.pos[1], place.pos[2]);
    const r = place.rot ?? [0, 0, 0];
    holder.rotation.set(deg(r[0]), deg(s * r[1]), deg(s * r[2]));
    const prop = def.build(this.propMat);
    prop.name = key;
    if (this.params.flat) prop.traverse((o) => ((o as THREE.Light).isLight ? o.removeFromParent() : undefined));
    holder.add(prop);
    upper.add(holder);
    this.adopt(holder);
    holder.updateMatrix();
    const a = new THREE.Vector3(...def.grip).applyMatrix4(holder.matrix);
    const b = new THREE.Vector3(-def.grip[0], def.grip[1], def.grip[2]).applyMatrix4(holder.matrix);
    return {L: a.x >= b.x ? a : b, R: a.x >= b.x ? b : a, centre: holder.position.clone()};
  }

  private build() {
    this.clear();
    const {shape: S, colors: C, pose: P, roughness} = this.params;
    const deg = THREE.MathUtils.degToRad;
    const headMat = this.mat(C.head, roughness);
    const thoraxMat = this.mat(C.thorax, roughness);
    const abdomenMat = this.mat(C.abdomen, roughness);
    const eyeMat = this.mat(C.eye, 0.5, 0.45);
    const pupilMat = this.mat(C.pupil, 0.3);

    const aR = {x: S.abdomenWidth / 2, y: S.abdomenHeight / 2, z: S.abdomenDepth / 2};
    const tR = {x: S.thoraxWidth / 2, y: S.thoraxHeight / 2, z: S.thoraxDepth / 2};
    const hR = {x: S.headWidth / 2, y: S.headHeight / 2, z: S.headLen / 2};

    // ---- abdomen + hips (body frame). Height: seat, or from the lowest foot.
    const abdomen = new THREE.Group();
    abdomen.name = 'abdomenPivot';
    abdomen.rotation.x = deg(P.abdomenPitch);
    abdomen.rotation.z = -deg(P.abdomenRoll ?? 0);
    abdomen.add(this.ellipsoid('abdomen', aR.x, aR.y, aR.z, abdomenMat));
    abdomen.updateMatrix();

    const hip = (s: number) => {
      const {p, normal} = onEllipsoid(new THREE.Vector3(s * S.hipSpread, -1, S.hipFwd), aR.x, aR.y, aR.z);
      p.applyMatrix4(abdomen.matrix);
      normal.applyQuaternion(abdomen.quaternion);
      return {p, normal};
    };
    const legs = [
      {s: 1, pose: P.legL, root: hip(1)},
      {s: -1, pose: P.legR, root: hip(-1)},
    ];
    const footLift = S.footHeight * 0.75; // leg tip sits this far above the sole
    let centreY: number;
    if (P.seat === null) {
      const lowest = Math.min(...legs.map((l) => l.root.p.y + l.pose.tip[1] * S.legLen));
      centreY = footLift - lowest + (P.hop ?? 0);
    } else {
      // lowest point of the (pitched / rolled) abdomen on the seat
      let lowestOfAbdomen = 0;
      for (let i = 0; i <= 12; i++) {
        for (let j = 0; j < 24; j++) {
          const th = (i / 12) * Math.PI;
          const ph = (j / 24) * Math.PI * 2;
          const v = new THREE.Vector3(aR.x * Math.sin(th) * Math.cos(ph), -aR.y * Math.cos(th), aR.z * Math.sin(th) * Math.sin(ph));
          lowestOfAbdomen = Math.min(lowestOfAbdomen, v.applyQuaternion(abdomen.quaternion).y);
        }
      }
      centreY = P.seat - lowestOfAbdomen + (P.hop ?? 0);
    }
    abdomen.position.y = centreY;
    this.group.add(abdomen);

    for (const {s, pose, root} of legs) {
      const r0 = root.p.clone().add(new THREE.Vector3(0, centreY, 0));
      const n0 = root.normal.clone().add(new THREE.Vector3(0, -1.4, 0)).normalize();
      const start = r0.clone().addScaledVector(n0, -S.limbRadius * 1.2);
      const tip = r0.clone().add(new THREE.Vector3(s * pose.tip[0], pose.tip[1], pose.tip[2]).multiplyScalar(S.legLen));
      const d3 = new THREE.Vector3(s * pose.dir[0], pose.dir[1], pose.dir[2]);
      // spare leg length bows the knee forward
      const curve = hose(start, n0, tip, d3, S.legLen, {hint: new THREE.Vector3(0, 0, 0.8), aim: pose.aim});
      const name = s > 0 ? 'L' : 'R';
      this.group.add(this.mesh(`leg${name}`, new THREE.TubeGeometry(curve, 56, S.limbRadius, 14), abdomenMat, true));
      // foot: a bean, toes along its yaw, the hose enters the top of the heel half
      const foot = new THREE.Group();
      foot.name = `foot${name}`;
      foot.position.copy(tip);
      foot.rotation.order = 'YXZ';
      foot.rotation.y = deg(s * pose.footYaw);
      foot.rotation.x = -deg(pose.footPitch);
      const bean = this.ellipsoid(`foot${name}Mesh`, S.footWidth / 2, S.footHeight / 2, S.footLen / 2, abdomenMat);
      bean.position.set(0, -footLift + S.footHeight / 2, S.footLen * 0.18);
      foot.add(bean);
      foot.add(this.ellipsoid(`ankle${name}`, S.limbRadius * 1.15, S.limbRadius * 1.15, S.limbRadius * 1.15, abdomenMat));
      this.group.add(foot);
    }

    // ---- upper body: pivot on the top of the abdomen
    const top = new THREE.Vector3(0, aR.y, 0).applyQuaternion(abdomen.quaternion);
    const upper = new THREE.Group();
    upper.name = 'upper';
    upper.position.set(top.x, centreY + top.y, top.z);
    upper.rotation.order = 'YXZ';
    upper.rotation.y = deg(P.twist);
    upper.rotation.x = deg(P.lean);
    upper.rotation.z = -deg(P.tilt);
    this.group.add(upper);

    const thoraxC = new THREE.Vector3(0, tR.y - S.thoraxSink, S.thoraxFwd);
    const thorax = this.ellipsoid('thorax', tR.x, tR.y, tR.z, thoraxMat);
    thorax.position.copy(thoraxC);
    upper.add(thorax);

    const heldKey = heldProp(this.params.hold);
    const grips = heldKey && PROPS[heldKey] ? this.holdProp(upper, heldKey, P) : null;
    for (const s of [1, -1]) {
      const pose = s > 0 ? P.armL : P.armR;
      const {p, normal} = onEllipsoid(new THREE.Vector3(s, S.shoulderY, S.shoulderFwd), tR.x, tR.y, tR.z);
      const r0 = p.add(thoraxC);
      const start = r0.clone().addScaledVector(normal, -S.limbRadius * 1.2);
      const name = s > 0 ? 'L' : 'R';
      let curve: THREE.Curve<THREE.Vector3>;
      let tip: THREE.Vector3;
      if (grips) {
        // both hands on the prop: the hose comes in from outside and behind, heading in towards its middle
        const want = s > 0 ? grips.L : grips.R;
        const inward = grips.centre.clone().sub(want).setY(0);
        if (inward.lengthSq() < 1e-6) inward.set(-s, 0, 0);
        const d3 = inward.normalize().add(new THREE.Vector3(0, 0, 0.5)).normalize();
        const off = S.handRadius * 0.55;
        tip = want.clone().addScaledVector(d3, -off);
        // arms keep their length and bow; a far reach (the big bulb, over the head) gives them a little slack so they
        // still curve round it, as in the stills
        const L = Math.max(S.armLen, start.distanceTo(tip) / 0.82);
        curve = hose(start, normal, tip, d3, L);
        for (let i = 0; i < 2; i++) {
          // the hand ball sits off the hose end along its last direction: aim the end so the ball lands on the grip
          tip = want.clone().addScaledVector(curve.getTangent(1).normalize(), -off);
          curve = hose(start, normal, tip, d3, Math.max(L, start.distanceTo(tip) / 0.82));
        }
      } else {
        tip = r0.clone().add(new THREE.Vector3(s * pose.tip[0], pose.tip[1], pose.tip[2]).multiplyScalar(S.armLen));
        const d3 = new THREE.Vector3(s * pose.dir[0], pose.dir[1], pose.dir[2]).normalize();
        curve = hose(start, normal, tip, d3, S.armLen * (pose.stretch ?? 1), {aim: pose.aim});
      }
      upper.add(this.mesh(`arm${name}`, new THREE.TubeGeometry(curve, 64, S.limbRadius, 14), thoraxMat, true));
      const hand = this.ellipsoid(`hand${name}`, S.handRadius * 0.97, S.handRadius * 0.97, S.handRadius * 1.05, thoraxMat);
      const endDir = curve.getTangent(1).normalize();
      hand.position.copy(tip).addScaledVector(endDir, S.handRadius * 0.55);
      hand.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), endDir);
      upper.add(hand);
    }

    // ---- head: pivot on the top of the thorax
    const neck = new THREE.Group();
    neck.name = 'neck';
    neck.position.set(0, thoraxC.y + tR.y, thoraxC.z);
    neck.rotation.order = 'YXZ';
    neck.rotation.y = deg(P.headYaw);
    neck.rotation.x = deg(P.headPitch);
    neck.rotation.z = -deg(P.headRoll);
    upper.add(neck);

    // ---- worn things
    const wear = new Set(this.params.wear ?? []);
    if (wear.has('hipwalkie')) wear.add('belt');
    for (const k of ['belt', 'hipwalkie', 'backpack']) {
      if (!wear.has(k)) continue;
      const added = WEARABLES[k].build(this.propMat, {abdomen, upper, aR, tR, thoraxC});
      added.forEach((o) => this.adopt(o));
    }

    const head = new THREE.Group();
    head.name = 'head';
    head.position.set(0, hR.y - S.headSink, S.headFwd);
    neck.add(head);
    head.add(this.ellipsoid('headShell', hR.x, hR.y, hR.z, headMat));

    // snout: capsule along its own axis, rooted inside the face
    const sp = deg(S.snoutPitch);
    const sDir = new THREE.Vector3(0, -Math.sin(sp), Math.cos(sp));
    const face = onEllipsoid(new THREE.Vector3(0, S.snoutY * hR.y, hR.z), hR.x, hR.y, hR.z);
    // capsule total length = straight part + 2r; it sticks out snoutOut and reaches 2r back into the head
    const total = S.snoutOut + S.snoutRadius * 2;
    const snoutGeo = new THREE.CapsuleGeometry(S.snoutRadius, Math.max(0.001, total - S.snoutRadius * 2), 10, 20);
    const snout = this.mesh('snout', snoutGeo, headMat, true);
    snout.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sDir);
    snout.position.copy(face.p).addScaledVector(sDir, S.snoutOut - total / 2);
    const snoutWrap = new THREE.Group();
    snoutWrap.name = 'snoutWrap';
    snoutWrap.add(snout);
    snoutWrap.scale.set(1, S.snoutFlat, 1);
    snoutWrap.position.set(0, face.p.y * (1 - S.snoutFlat), 0);
    head.add(snoutWrap);

    // eyes: decals draped on the head. An ellipse is laid out in the tangent plane at the eye centre
    // (eyeRadius tall, eyeRadius * eyeAspect along the head) and every vertex is pushed back onto the ellipsoid,
    // then lifted eyeBulge along the surface normal, so the size is true on the surface whatever the head radii.
    const drape = (name: string, dir: THREE.Vector3, rx: number, ry: number, lift: number, mat: THREE.Material) => {
      const c = onEllipsoid(dir, hR.x, hR.y, hR.z);
      const fwd = new THREE.Vector3(0, 0, 1).projectOnPlane(c.normal).normalize();
      const up = new THREE.Vector3().crossVectors(c.normal, fwd).normalize(); // fwd x up = outward normal
      const rings = 12;
      const segs = 72;
      const pos: number[] = [];
      const put = (q: THREE.Vector3) => {
        const sp = onEllipsoid(q, hR.x, hR.y, hR.z);
        sp.p.addScaledVector(sp.normal, lift);
        pos.push(sp.p.x, sp.p.y, sp.p.z);
      };
      put(c.p);
      for (let i = 1; i <= rings; i++) {
        const k = i / rings;
        for (let j = 0; j < segs; j++) {
          const a = (j / segs) * Math.PI * 2;
          put(c.p.clone().addScaledVector(fwd, Math.cos(a) * rx * k).addScaledVector(up, Math.sin(a) * ry * k));
        }
      }
      const idx: number[] = [];
      const v = (i: number, j: number) => 1 + (i - 1) * segs + (j % segs);
      for (let j = 0; j < segs; j++) idx.push(0, v(1, j), v(1, j + 1));
      for (let i = 1; i < rings; i++) {
        for (let j = 0; j < segs; j++) idx.push(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = this.mesh(name, g, mat, true);
      m.castShadow = false;
      return {mesh: m, centre: c.p, fwd};
    };
    for (const s of [1, -1]) {
      const az = deg(S.eyeAz);
      const el = deg(S.eyeEl);
      const d = new THREE.Vector3(s * Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const name = s > 0 ? 'L' : 'R';
      const rx = S.eyeRadius * S.eyeAspect;
      const ry = S.eyeRadius;
      const white = drape(`eye${name}`, d, rx, ry, S.eyeBulge, eyeMat);
      head.add(white.mesh);
      // pupil: same shape scaled, centre slid along the head towards the snout (+) or the back (-)
      const pc = white.centre.clone().addScaledVector(white.fwd, rx * (1 - S.pupilScale) * S.pupilFwd);
      head.add(drape(`pupil${name}`, pc, rx * S.pupilScale, ry * S.pupilScale, S.eyeBulge + 0.0015, pupilMat).mesh);
    }
  }
}
