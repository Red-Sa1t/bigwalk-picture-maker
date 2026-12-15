import type {BgGrade} from './grade';
import {heldProp} from './props';
import {mirrorPose, POSES, walkPose, type WalklingPose} from './walkling';

// A scene is one game screenshot with walklings standing in it. Scenes live in scenes/<name>.json and are
// made and edited on compose.html. The camera stands at the origin, a walkling's eye height above the floor
// it is on, looking down -z with +x to the right.

/** one walkling in a scene */
export interface Figure {
  palette: string;
  /** a key of POSES ('walk' uses phase) */
  pose: string;
  /** walk-cycle phase when pose is 'walk' */
  phase?: number;
  /** floor position [x, z] (z negative = in front of the camera) */
  at: [number, number];
  /** height of the floor under this figure (steps, furniture), camera floor = 0 */
  y: number;
  /** facing relative to the camera, deg: 0 = facing the camera, 180 = back to it, + = turned to our right */
  face: number;
  /** added head yaw / pitch / roll, deg */
  head?: [number, number, number?];
  lean?: number;
  /** swap the pose's left and right (wave / point with the other hand) */
  mirror?: boolean;
  scale?: number;
  /** drawn over the occlusion mask (stands in front of whatever the mask covers) */
  front?: boolean;
  /** the prop it holds, in both hands (a key of PROPS); files from before two-handed holding have {L, R} */
  hold?: string | {L?: string; R?: string};
  /** things worn (keys of WEARABLES: belt, hipwalkie, backpack) */
  wear?: string[];
}

/** one brush stroke of the occlusion mask, in image pixels */
export interface Stroke {
  erase?: boolean;
  size: number;
  pts: [number, number][];
}

export interface Scene {
  name: string;
  /** backdrop, served from ../resources (e.g. /images/xxx.jpg) */
  bg: string;
  /** vertical field of view, deg */
  fov: number;
  /** image row (px from the top) of the horizon: where the camera's floor would vanish */
  horizon: number;
  /** camera height above its floor */
  eye: number;
  roll?: number;
  /** sun direction in camera terms: az 0 = from behind the camera, +90 = from the right; alt above the horizon */
  sun: {az: number; alt: number; power?: number; color?: string};
  /** shadow darkness on the floor, 0..1 */
  shadow?: number;
  exposure?: number;
  env?: number;
  hemi?: number;
  note?: string;
  /** backdrop grading (背景调色); missing = DEFAULT_GRADE in grade.ts */
  grade?: BgGrade;
  figures: Figure[];
  /** backdrop pixels painted here are drawn back over the figures (railings, furniture in front of them) */
  mask: Stroke[];
}

export const newScene = (name: string, bg: string): Scene => ({
  name,
  bg,
  fov: 60,
  horizon: 800,
  eye: 1.4,
  sun: {az: -40, alt: 55},
  figures: [],
  mask: [],
});

/** world yaw that turns a figure standing at [x, z] to face the camera */
export const yawToCamera = (at: [number, number]) => (Math.atan2(-at[0], -at[1]) * 180) / Math.PI;

export const poseOf = (f: Figure): WalklingPose => {
  const p0 = f.pose === 'walk' ? walkPose(f.phase ?? 0) : (POSES[f.pose] ?? POSES.stand)();
  // mirror first, so f.head keeps meaning the same direction whichever hand the pose uses
  const p = f.mirror ? mirrorPose(p0) : p0;
  if (f.head) {
    p.headYaw += f.head[0];
    p.headPitch += f.head[1];
    p.headRoll += f.head[2] ?? 0;
  }
  if (f.lean) p.lean += f.lean;
  return p;
};

/** the prop it holds (mirror flips where the pose holds it through the pose) */
export const holdOf = (f: Figure): string | undefined => heldProp(f.hold);

/** Chinese names for the pose menu */
export const POSE_LABELS: Record<string, string> = {
  stand: '站立',
  walk: '走路',
  cheer: '举手',
  wave: '挥手',
  point: '指向',
  sit: '坐地',
  leap: '跳跃欢呼',
  run: '冲刺',
  hail: '用力挥手',
  lookthere: '看那边',
  lounge: '仰坐翘腿',
  sitcheer: '坐着欢呼',
  akimbo: '叉腰',
  dance: '跳舞',
  peer: '手搭凉棚',
  talk: '用对讲机',
  shout: '拿喇叭喊',
  holdup: '举灯',
  carry: '抱电台',
  hug: '抱灯泡',
};
