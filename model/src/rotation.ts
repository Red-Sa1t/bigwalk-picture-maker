import * as THREE from 'three';
import type {Figure} from './scene';
import {yawToCamera} from './scene';

export type Angles = {yaw: number; pitch: number; roll: number};
export const zeroAngles = (): Angles => ({yaw: 0, pitch: 0, roll: 0});
export const wrap360 = (n: number) => ((n % 360) + 360) % 360;
export const signedAngle = (n: number) => wrap360(n + 180) - 180;
const rad = THREE.MathUtils.degToRad;
const degrees = THREE.MathUtils.radToDeg;
export const rotation = (a: Angles) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(a.pitch), rad(a.yaw), rad(a.roll), 'YXZ'));
export const figureRotation = (f: Figure, bearing = 0) =>
  rotation({yaw: f.face + bearing, pitch: f.bodyPitch ?? 0, roll: f.bodyRoll ?? 0});
export const sceneRotation = (f: Figure) => figureRotation(f, yawToCamera(f.at));

/** Convert world quaternion back to legacy camera-relative yaw plus root pitch/roll. */
export const setFigureRotation = (f: Figure, q: THREE.Quaternion, bearing = 0) => {
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  f.face = signedAngle(degrees(e.y) - bearing);
  f.bodyPitch = signedAngle(degrees(e.x));
  f.bodyRoll = signedAngle(degrees(e.z));
};
export const positionOf = (f: Figure) => new THREE.Vector3(f.at[0], f.y, f.at[1]);

/** Rotate the complete layout around a common centre; distances, poses and scales are invariant. */
export function rotateSceneFigures(figures: Figure[], pivot: THREE.Vector3, before: Angles, after: Angles) {
  const bearing = yawToCamera([pivot.x, pivot.z]);
  const basis = rotation({yaw: bearing, pitch: 0, roll: 0});
  const delta = basis.clone().multiply(rotation(after)).multiply(rotation(before).invert()).multiply(basis.clone().invert());
  return figures.map(f => {
    const q = delta.clone().multiply(sceneRotation(f));
    const p = positionOf(f).sub(pivot).applyQuaternion(delta).add(pivot);
    const next: Figure = {...f, at: [p.x, p.z], y: p.y};
    setFigureRotation(next, q, yawToCamera(next.at));
    return next;
  });
}
