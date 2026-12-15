/** Image-space horizon calibration. Positive roll slopes down to the right. */
export type Pt = {u: number; v: number};
const radians = (degrees: number) => degrees * Math.PI / 180;

export const horizonAt = (u: number, width: number, horizon: number, roll: number) =>
  horizon + (u - width / 2) * Math.tan(radians(roll));

/** Camera pitch for the horizon's centre row, accounting for camera roll. */
export const cameraPitch = (horizon: number, roll: number, fov: number, height: number) =>
  Math.atan(((height / 2 - horizon) / (height / 2)) * Math.tan(radians(fov) / 2) * Math.cos(radians(roll)));

export const horizonFromPoints = (a: Pt, b: Pt, width: number, minDx: number) => {
  const dx = b.u - a.u;
  if (Math.abs(dx) < minDx || dx === 0) return null;
  const slope = (b.v - a.v) / dx;
  const roll = Math.atan(slope) * 180 / Math.PI;
  if (!Number.isFinite(roll) || Math.abs(roll) > 80) return null;
  const horizon = a.v + (width / 2 - a.u) * slope;
  if (!Number.isFinite(horizon)) return null;
  return {horizon, roll};
};
