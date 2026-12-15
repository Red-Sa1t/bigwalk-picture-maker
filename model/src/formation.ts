import {CAST, PALETTES, DEFAULT_SHAPE, POSES, isHandGesture, type WalklingShape, type WalklingColors} from './walkling';
import {PROPS, WEARABLES} from './props';
import {holdOf, type Figure} from './scene';

/** Model coordinates: x right, y up, z forward, face is absolute world yaw. */
export interface Formation {
  version: 1;
  name: string;
  figures: Figure[];
}

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Expected object');
  return v as Record<string, unknown>;
};
const number = (v: unknown, min: number, max: number, label: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw Error('Invalid ' + label);
  return v;
};
const text = (v: unknown, label: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 100) throw Error('Invalid ' + label);
  return v;
};
export const normalizeYaw = (a: number) => ((a % 360 + 540) % 360) - 180;
export const MAX_FIGURES = 30;

// Ranges are shared by the model UI and the file validator.
export const SHAPE_RANGES: Partial<Record<keyof WalklingShape, [number, number, number]>> = {
  headLen: [0.2, 0.55, 0.005], headWidth: [0.2, 0.45, 0.005], headHeight: [0.2, 0.45, 0.005],
  headSink: [0, 0.1, 0.002], headFwd: [-0.1, 0.12, 0.002],
  snoutRadius: [0.02, 0.08, 0.001], snoutOut: [0.02, 0.2, 0.002], snoutPitch: [-30, 40, 1], snoutY: [-0.6, 0.4, 0.01], snoutFlat: [0.6, 1.2, 0.01],
  eyeRadius: [0.03, 0.13, 0.001], pupilScale: [0.3, 0.8, 0.01], eyeAz: [35, 130, 1], eyeEl: [-20, 40, 1], eyeAspect: [0.8, 1.5, 0.01], pupilFwd: [-1, 1, 0.01], eyeBulge: [-0.005, 0.02, 0.001],
  thoraxWidth: [0.15, 0.4, 0.005], thoraxHeight: [0.12, 0.35, 0.005], thoraxDepth: [0.15, 0.4, 0.005], thoraxSink: [0, 0.08, 0.002], thoraxFwd: [-0.1, 0.15, 0.002],
  abdomenWidth: [0.3, 0.7, 0.005], abdomenHeight: [0.3, 0.7, 0.005], abdomenDepth: [0.3, 0.7, 0.005],
  limbRadius: [0.015, 0.06, 0.001], armLen: [0.3, 1, 0.005], legLen: [0.2, 0.8, 0.005], handRadius: [0.04, 0.12, 0.001],
  footLen: [0.08, 0.3, 0.002], footWidth: [0.05, 0.18, 0.002], footHeight: [0.04, 0.14, 0.002],
  hipSpread: [0, 1, 0.01], hipFwd: [-0.5, 0.6, 0.01], shoulderY: [-0.7, 0.5, 0.01], shoulderFwd: [-0.5, 0.5, 0.01],
};

export function parseFormation(value: unknown): Formation {
  const o = obj(value);
  if (o.version !== 1 || !Array.isArray(o.figures) || !o.figures.length || o.figures.length > MAX_FIGURES) throw Error('Unsupported formation version or figure count (1–30)');
  const name = text(o.name, 'name');
  const figures = o.figures.map((v): Figure => {
    const f = obj(v);
    const palette = text(f.palette, 'palette');
    const pose = text(f.pose, 'pose');
    if (!Object.hasOwn(CAST, palette) && !Object.hasOwn(PALETTES, palette)) throw Error('Unknown palette');
    if (!Object.hasOwn(POSES, pose)) throw Error('Unknown pose');
    if (!Array.isArray(f.at) || f.at.length !== 2) throw Error('Invalid position');
    const result: Figure = {
      palette, pose, at: [number(f.at[0], -100, 100, 'x'), number(f.at[1], -100, 100, 'z')],
      y: number(f.y, -100, 100, 'y'), face: number(f.face, -180, 180, 'yaw'),
    };
    if (f.bodyPitch !== undefined) result.bodyPitch = number(f.bodyPitch, -360, 360, 'body pitch');
    if (f.bodyRoll !== undefined) result.bodyRoll = number(f.bodyRoll, -360, 360, 'body roll');
    if (f.scale !== undefined) result.scale = number(f.scale, 0.3, 3, 'scale');
    if (f.phase !== undefined) result.phase = number(f.phase, 0, 1, 'phase');
    if (f.lean !== undefined) result.lean = number(f.lean, -60, 60, 'lean');
    if (f.roughness !== undefined) result.roughness = number(f.roughness, 0.2, 1, 'roughness');
    for (const k of ['mirror', 'front'] as const) {
      if (f[k] !== undefined) {
        if (typeof f[k] !== 'boolean') throw Error('Invalid ' + k);
        result[k] = f[k];
      }
    }
    if (f.head !== undefined) {
      if (!Array.isArray(f.head) || f.head.length < 2 || f.head.length > 3) throw Error('Invalid head');
      result.head = [number(f.head[0], -90, 90, 'head yaw'), number(f.head[1], -45, 45, 'head pitch'), number(f.head[2] ?? 0, -45, 45, 'head roll')];
    }
    if (f.shape !== undefined) {
      const shape = obj(f.shape);
      result.shape = {...DEFAULT_SHAPE};
      for (const k of Object.keys(DEFAULT_SHAPE) as (keyof WalklingShape)[]) {
        const r = SHAPE_RANGES[k];
        if (shape[k] !== undefined) result.shape[k] = number(shape[k], r ? Math.min(r[0], DEFAULT_SHAPE[k]) : -10, r ? Math.max(r[1], DEFAULT_SHAPE[k]) : 10, 'shape.' + k);
      }
    }
    if (f.colors !== undefined) {
      const c = obj(f.colors);
      const colors = {} as WalklingColors;
      for (const k of ['head', 'thorax', 'abdomen', 'eye', 'pupil'] as const) {
        const s = c[k];
        if (typeof s !== 'string' || !/^#[0-9a-f]{6}$/i.test(s)) throw Error('Invalid color ' + k);
        colors[k] = s;
      }
      result.colors = colors;
    }
    if (f.hold !== undefined) {
      const hold = holdOf(f as unknown as Figure);
      if (hold && !Object.hasOwn(PROPS, hold)) throw Error('Unknown prop');
      if (hold && isHandGesture(pose)) throw Error('Hand gesture cannot hold a two-handed prop');
      result.hold = hold;
    }
    if (f.wear !== undefined) {
      if (!Array.isArray(f.wear) || f.wear.some(k => typeof k !== 'string' || !Object.hasOwn(WEARABLES, k))) throw Error('Unknown wearable');
      result.wear = [...new Set(f.wear)] as string[];
    }
    return result;
  });
  return {version: 1, name, figures};
}

export const formationFile = (onLoad: (formation: Formation) => void, onError: (message: string) => void) => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw Error('File too large');
      onLoad(parseFormation(JSON.parse(await file.text())));
    } catch (e) { onError(String(e)); }
  });
  input.click();
};

export async function saveFormation(f: Formation): Promise<string> {
  const response = await fetch('/__formation?name=' + encodeURIComponent(f.name), {method: 'POST', body: JSON.stringify(parseFormation(f), null, 2) + '\n'});
  if (!response.ok) throw Error(await response.text());
  return response.text();
}
export async function listFormations(): Promise<string[]> {
  const response = await fetch('/__list?dir=formations');
  if (!response.ok) throw Error(await response.text());
  const names: unknown = await response.json();
  if (!Array.isArray(names) || names.some(n => typeof n !== 'string')) throw Error('Invalid formation list');
  return names;
}
export async function loadFormation(name: string): Promise<Formation> {
  const response = await fetch('/__formation?name=' + encodeURIComponent(name));
  if (!response.ok) throw Error(await response.text());
  return parseFormation(await response.json());
}
