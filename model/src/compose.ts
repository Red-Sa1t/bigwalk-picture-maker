import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import GUI from 'lil-gui';
import {CAST, DEFAULT_SHAPE, paletteOf, Walkling} from './walkling';
import {holdOf, newScene, poseOf, POSE_LABELS, yawToCamera, setFigurePose, setFigureHold, type Figure, type Scene, type Stroke} from './scene';
import {POSE_PROPS, PROP_LABELS, WEAR_LABELS} from './props';
import {DEFAULT_GRADE, makeGrader, type BgGrade} from './grade';
import {cameraPitch, horizonAt, horizonFromPoints, type Pt} from './horizon';
import {clone, formationFile, listFormations, loadFormation, normalizeYaw, parseFormation, type Formation} from './formation';
import {type Angles, zeroAngles, wrap360, signedAngle, rotation, figureRotation, sceneRotation, setFigureRotation, positionOf, rotateSceneFigures} from './rotation';

// Compose / annotation page. Open a game screenshot, draw a box around where a walkling should be, pick its
// pose and facing: the figure is placed in 3D so that it fills the box. The camera stands at a walkling's eye
// height and is pitched so the floor's horizon lands where it is in the screenshot, so a box fixes both how far
// away the figure is (its height on screen) and how high its floor is (where its bottom is). Scenes are saved
// to scenes/<name>.json as you edit; S writes the finished frame to ../renders.

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;
const view = $<HTMLCanvasElement>('view');
const maskview = $<HTMLCanvasElement>('maskview');
const overlay = $<SVGSVGElement>('overlay');
const frame = $<HTMLDivElement>('frame');
const stage = $<HTMLDivElement>('stage');
const statusEl = $<HTMLSpanElement>('status');
const warnEl = $<HTMLSpanElement>('warn');
const hintEl = $<HTMLSpanElement>('hint');
const picker = $<HTMLDivElement>('picker');
const ctx = view.getContext('2d')!;
const mctx = maskview.getContext('2d')!;

const deg = THREE.MathUtils.degToRad;
const round = (x: number, k = 1000) => Math.round(x * k) / k;
const canvas = () => document.createElement('canvas');

// ---------------------------------------------------------------- 3D
const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
renderer.setPixelRatio(1);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const three = new THREE.Scene();
three.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(60, 16 / 10, 0.05, 600);
camera.rotation.order = 'YXZ';
const hemi = new THREE.HemisphereLight('#cfe3ff', '#8a6a4a', 0.7);
const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.radius = 5;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.01;
three.add(hemi, sun, sun.target);
const cast = new THREE.Group();
three.add(cast);
const catcherMat = new THREE.ShadowMaterial({opacity: 0.35, color: '#1d1008'});
const catcherGeo = new THREE.CircleGeometry(1.1, 48);

// ---------------------------------------------------------------- state
let scene: Scene = newScene('untitled', '');
let bg: HTMLImageElement | null = null;
let W = 2560;
let H = 1600;
let style: 'flat' | 'lit' = new URLSearchParams(location.search).get('style') === 'lit' ? 'lit' : 'flat';
let sel = -1;

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}
/** a figure as built: its walkling, a shadow catcher under it, and sample points for measuring it on screen */
interface Live {
  w: Walkling;
  catcher: THREE.Mesh;
  key: string;
  pts: Float32Array;
  rect: Rect | null;
}
let live: Live[] = [];

const backLayer = canvas();
const frontLayer = canvas();
const occLayer = canvas();
const maskCanvas = canvas();
let hasFront = false;
const grader = makeGrader();
let gradedKey = '';

const ui = {
  mode: 'place' as 'place' | 'horizon' | 'formation' | 'paint' | 'erase',
  brush: 60,
  showMask: false,
  showBoxes: true,
  newPose: 'stand',
};

// ---------------------------------------------------------------- camera + projection
const PV = new THREE.Matrix4();
const updateCamera = () => {
  camera.fov = scene.fov;
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  const pitch = cameraPitch(scene.horizon, scene.roll ?? 0, scene.fov, H);
  camera.position.set(0, scene.eye, 0);
  camera.rotation.set(-pitch, 0, deg(scene.roll ?? 0));
  camera.updateMatrixWorld();
  PV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
};
const pxPerUnit = () => H / 2 / Math.tan(deg(scene.fov) / 2);

/** world point to image px; false when it is behind the camera */
const project = (x: number, y: number, z: number, out: {u: number; v: number}) => {
  const e = PV.elements;
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  if (w <= 1e-4) return false;
  out.u = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) * 0.5 * W;
  out.v = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * 0.5 * H;
  return true;
};
/** direction of the camera ray through image px (u, v) */
const rayDir = (u: number, v: number) =>
  new THREE.Vector3((u / W) * 2 - 1, 1 - (v / H) * 2, 0.5).unproject(camera).sub(camera.position).normalize();

const tmp = {u: 0, v: 0};
/** screen rect of a figure's sample points placed at (x, y, z), turned yaw (rad), scaled s */
const rectAt = (pts: Float32Array, x: number, y: number, z: number, q: THREE.Quaternion, s: number): Rect | null => {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const lx = pts[i], ly = pts[i + 1], lz = pts[i + 2];
    if (!project(x + s * (m[0]*lx + m[4]*ly + m[8]*lz), y + s * (m[1]*lx + m[5]*ly + m[9]*lz), z + s * (m[2]*lx + m[6]*ly + m[10]*lz), tmp)) return null;
    if (tmp.u < l) l = tmp.u;
    if (tmp.u > r) r = tmp.u;
    if (tmp.v < t) t = tmp.v;
    if (tmp.v > b) b = tmp.v;
  }
  return {l, t, r, b};
};
const worldYaw = (f: Figure) => deg(yawToCamera(f.at) + f.face);
const rectOf = (f: Figure, lv: Live) => rectAt(lv.pts, f.at[0], f.y, f.at[1], sceneRotation(f), f.scale ?? 1);

/**
 * Place a figure so its screen rect fills box: how tall it is on screen sets its distance, where its bottom is
 * sets the height of its floor, the box's middle sets the sideways position.
 */
const solve = (f: Figure, lv: Pick<Live, 'pts'>, box: Rect) => {
  const s = f.scale ?? 1;
  const uc = (box.l + box.r) / 2;
  const want = Math.max(4, box.b - box.t);
  // rays through the horizon row are level: this one gives the figure's bearing
  const d = rayDir(uc, horizonAt(uc, W, scene.horizon, scene.roll ?? 0));
  d.y = 0;
  d.normalize();
  const place = (D: number, off: number) => {
    const X = d.x * D - d.z * off;
    const Z = d.z * D + d.x * off;
    const q = figureRotation(f, yawToCamera([X, Z]));
    // floor height that puts the rect's bottom on the box's bottom (searched within ~75 deg of level)
    let lo = scene.eye - D * 4;
    let hi = scene.eye + D * 4;
    let rect: Rect | null = null;
    let y = 0;
    for (let i = 0; i < 34; i++) {
      y = (lo + hi) / 2;
      rect = rectAt(lv.pts, X, y, Z, q, s);
      if (!rect) {
        if (y > scene.eye) hi = y;
        else lo = y;
      } else if (rect.b > box.b) lo = y;
      else hi = y;
    }
    return {X, Z, y, rect};
  };
  let off = 0;
  let res = place(4, 0);
  for (let pass = 0; pass < 3; pass++) {
    // distance: farther = shorter on screen
    let lo = Math.log(0.2);
    let hi = Math.log(500);
    let D = 4;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      D = Math.exp(m);
      res = place(D, off);
      if (!res.rect || res.rect.b - res.rect.t > want) lo = m;
      else hi = m;
    }
    if (!res.rect || pass === 2) break;
    // asymmetric poses: slide sideways so the rect's middle matches the box's
    off += ((uc - (res.rect.l + res.rect.r) / 2) * D) / pxPerUnit();
  }
  f.at = [round(res.X), round(res.Z)];
  f.y = round(res.y);
};

// ---------------------------------------------------------------- figures
const figureKey = (f: Figure) => JSON.stringify([f.pose, f.phase, f.mirror, f.head, f.lean, f.palette, f.hold, f.wear, f.shape, f.colors, f.roughness, style]);

/** sample points (figure-local): per mesh, its extreme vertices up / down and in 8 directions around */
const samplePoints = (g: THREE.Group) => {
  g.position.set(0, 0, 0);
  g.rotation.set(0, 0, 0);
  g.scale.set(1, 1, 1);
  g.updateMatrixWorld(true);
  const dirs = [...Array(8)].map((_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
  const out: number[] = [];
  const v = new THREE.Vector3();
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position');
    const best: {s: number; p: [number, number, number]}[] = [...Array(10)].map(() => ({s: -Infinity, p: [0, 0, 0]}));
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      const scores = [v.y, -v.y, ...dirs.map(([a, b]) => a * v.x + b * v.z)];
      scores.forEach((sc, k) => {
        if (sc > best[k].s) best[k] = {s: sc, p: [v.x, v.y, v.z]};
      });
    }
    best.forEach((b) => out.push(...b.p));
  });
  return new Float32Array(out);
};

const figureParams = (f: Figure) => ({
  pose: poseOf(f),
  shape: {...DEFAULT_SHAPE, ...f.shape},
  colors: f.colors ?? {...paletteOf(f.palette), eye: '#f6f4ee', pupil: '#0c0c0c'},
  roughness: f.roughness ?? 0.62,
  flat: style === 'flat',
  hold: holdOf(f),
  wear: f.wear,
});
const buildLive = (f: Figure, lv?: Live): Live => {
  const params = figureParams(f);
  if (!lv) {
    const w = new Walkling(params);
    const catcher = new THREE.Mesh(catcherGeo, catcherMat);
    catcher.rotation.x = -Math.PI / 2;
    catcher.receiveShadow = true;
    cast.add(w.group, catcher);
    lv = {w, catcher, key: '', pts: new Float32Array(), rect: null};
  } else lv.w.set(params);
  lv.key = figureKey(f);
  lv.pts = samplePoints(lv.w.group);
  return lv;
};

/** bring the built figures in line with scene.figures (rebuilds only what changed) */
const syncLive = () => {
  while (live.length > scene.figures.length) {
    const lv = live.pop()!;
    lv.w.dispose();
    cast.remove(lv.w.group, lv.catcher);
  }
  scene.figures.forEach((f, i) => {
    let lv = live[i];
    if (!lv || lv.key !== figureKey(f)) lv = live[i] = buildLive(f, lv);
    const g = lv.w.group;
    g.position.set(f.at[0], f.y, f.at[1]);
    g.quaternion.copy(sceneRotation(f));
    g.scale.setScalar(f.scale ?? 1);
    lv.catcher.position.set(f.at[0], f.y + 0.003, f.at[1]);
    lv.catcher.scale.setScalar(f.scale ?? 1);
    lv.rect = rectOf(f, lv);
  });
};

// ---------------------------------------------------------------- drawing
const render3d = () => {
  updateCamera();
  syncLive();
  renderer.toneMappingExposure = scene.exposure ?? 1;
  three.environmentIntensity = scene.env ?? 0.55;
  hemi.intensity = scene.hemi ?? 0.7;
  catcherMat.opacity = scene.shadow ?? 0.35;

  // sun from (az, alt) in camera terms, aimed at the figures
  const box = new THREE.Box3();
  live.forEach((lv) => box.expandByObject(lv.w.group));
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -5), new THREE.Vector3(1, 2, -3));
  const centre = box.getCenter(new THREE.Vector3());
  const span = Math.max(box.getSize(new THREE.Vector3()).length(), 2);
  const az = deg(scene.sun.az);
  const alt = deg(scene.sun.alt);
  sun.intensity = scene.sun.power ?? 2.4;
  sun.color.set(scene.sun.color ?? '#fff4e0');
  sun.position.copy(centre).add(new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt)).multiplyScalar(span * 2));
  sun.target.position.copy(centre);
  Object.assign(sun.shadow.camera, {left: -span, right: span, top: span, bottom: -span, near: 0.1, far: span * 5});
  sun.shadow.camera.updateProjectionMatrix();

  // two passes: figures behind the occlusion mask, then those marked as standing in front of it
  const lit = style === 'lit';
  const pass = (front: boolean, layer: HTMLCanvasElement) => {
    scene.figures.forEach((f, i) => {
      const on = !!f.front === front;
      live[i].w.group.visible = on;
      live[i].catcher.visible = on && lit;
    });
    renderer.render(three, camera);
    const c = layer.getContext('2d')!;
    c.clearRect(0, 0, W, H);
    c.drawImage(renderer.domElement, 0, 0);
  };
  pass(false, backLayer);
  hasFront = scene.figures.some((f) => f.front);
  if (hasFront) pass(true, frontLayer);
  live.forEach((lv) => (lv.w.group.visible = true));
};

const gradeOf = (): BgGrade => ({...DEFAULT_GRADE, ...scene.grade});

/** the backdrop as drawn: the screenshot, graded when the scene's 背景调色 is on (kept until the grade changes) */
const backdrop = (): HTMLImageElement | HTMLCanvasElement | null => {
  if (!bg) return null;
  const g = gradeOf();
  if (!g.on) return bg;
  const key = [bg.src, W, H, g.lift, g.level, g.sat].join('|');
  if (key !== gradedKey) {
    grader.draw(bg, W, H, g);
    gradedKey = key;
  }
  return grader.canvas;
};

/** redraw only the composite (backdrop grading changed), at most once a frame */
let regradeFrame = 0;
const regrade = () => {
  if (regradeFrame) return;
  regradeFrame = requestAnimationFrame(() => {
    regradeFrame = 0;
    composite();
  });
};

const composite = () => {
  ctx.clearRect(0, 0, W, H);
  const back = backdrop();
  if (back) ctx.drawImage(back, 0, 0, W, H);
  ctx.drawImage(backLayer, 0, 0);
  if (back && scene.mask.length) {
    const o = occLayer.getContext('2d')!;
    o.globalCompositeOperation = 'source-over';
    o.clearRect(0, 0, W, H);
    o.drawImage(maskCanvas, 0, 0);
    o.globalCompositeOperation = 'source-in';
    o.drawImage(back, 0, 0, W, H);
    o.globalCompositeOperation = 'source-over';
    ctx.drawImage(occLayer, 0, 0);
  }
  if (hasFront) ctx.drawImage(frontLayer, 0, 0);
};

const drawStroke = (c: CanvasRenderingContext2D, s: Stroke, from = 0) => {
  c.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  c.fillStyle = c.strokeStyle = '#fff';
  c.lineWidth = s.size;
  c.lineCap = c.lineJoin = 'round';
  if (from === 0) {
    c.beginPath();
    c.arc(s.pts[0][0], s.pts[0][1], s.size / 2, 0, Math.PI * 2);
    c.fill();
  }
  c.beginPath();
  for (let i = Math.max(1, from); i < s.pts.length; i++) {
    c.moveTo(s.pts[i - 1][0], s.pts[i - 1][1]);
    c.lineTo(s.pts[i][0], s.pts[i][1]);
  }
  c.stroke();
  c.globalCompositeOperation = 'source-over';
};
const replayMask = () => {
  const c = maskCanvas.getContext('2d')!;
  c.clearRect(0, 0, W, H);
  scene.mask.forEach((s) => drawStroke(c, s));
};
const drawMaskView = () => {
  mctx.clearRect(0, 0, W, H);
  if (ui.mode !== 'paint' && ui.mode !== 'erase' && !ui.showMask) return;
  mctx.globalCompositeOperation = 'source-over';
  mctx.fillStyle = '#ff2bd6';
  mctx.fillRect(0, 0, W, H);
  mctx.globalCompositeOperation = 'destination-in';
  mctx.drawImage(maskCanvas, 0, 0);
  mctx.globalCompositeOperation = 'source-over';
};

let drawing: Rect | null = null;
let cursor: Pt | null = null;
let horizonStart: Pt | null = null;
let pendingFormation: Formation | null = null;
const drawOverlay = () => {
  const k = W / Math.max(1, frame.clientWidth); // image px per screen px
  const parts: string[] = [];
  const label = (x: number, y: number, text: string, fill: string) =>
    `<text x="${x}" y="${y}" font-size="${13 * k}" font-family="system-ui,sans-serif" fill="${fill}" stroke="#000" stroke-width="${3 * k}" paint-order="stroke">${text}</text>`;
  if (scene.horizonVisible !== false && ui.mode !== 'horizon') {
    const left = horizonAt(0, W, scene.horizon, scene.roll ?? 0);
    const right = horizonAt(W, W, scene.horizon, scene.roll ?? 0);
    parts.push(`<line x1="0" x2="${W}" y1="${left}" y2="${right}" stroke="#4fc3f7" stroke-width="${1.5 * k}" stroke-dasharray="${10 * k} ${7 * k}"/>`);
    parts.push(label(6 * k, left - 5 * k, '地平线', '#4fc3f7'));
  }
  if (ui.showBoxes) {
    scene.figures.forEach((f, i) => {
      const r = live[i]?.rect;
      if (!r) return;
      const on = i === sel;
      const inGroup = !!scene.figures[sel]?.formationId && f.formationId === scene.figures[sel]?.formationId;
      const col = on ? '#ffd84a' : inGroup ? '#64d8ff' : 'rgba(255,255,255,0.75)';
      parts.push(
        `<rect x="${r.l}" y="${r.t}" width="${r.r - r.l}" height="${r.b - r.t}" fill="none" stroke="${col}" stroke-width="${(on ? 2 : 1.2) * k}" ${on ? '' : `stroke-dasharray="${6 * k} ${4 * k}"`}/>`,
      );
      // where its floor is (under a jumping figure this is the ground below it)
      if (project(f.at[0], f.y, f.at[1], tmp)) {
        parts.push(`<ellipse cx="${tmp.u}" cy="${tmp.v}" rx="${9 * k}" ry="${3.5 * k}" fill="none" stroke="${col}" stroke-width="${1.2 * k}"/>`);
      }
      const name = POSE_LABELS[f.pose] ?? f.pose;
      parts.push(label(r.l, r.t - 5 * k, `${i + 1} ${name}${f.mirror ? '（镜像）' : ''}${f.front ? ' · 在遮挡前' : ''}`, col));
      if (on) {
        for (const [x, y] of [
          [r.l, r.t],
          [r.r, r.t],
          [r.r, r.b],
          [r.l, r.b],
        ]) {
          parts.push(`<rect x="${x - 5 * k}" y="${y - 5 * k}" width="${10 * k}" height="${10 * k}" fill="#ffd84a" stroke="#000" stroke-width="${k}"/>`);
        }
      }
    });
  }
  if (drawing) {
    const r = drawing;
    parts.push(
      `<rect x="${Math.min(r.l, r.r)}" y="${Math.min(r.t, r.b)}" width="${Math.abs(r.r - r.l)}" height="${Math.abs(r.b - r.t)}" fill="rgba(255,216,74,0.12)" stroke="#ffd84a" stroke-width="${2 * k}"/>`,
    );
  }
  if (ui.mode === 'horizon' && horizonStart) {
    if (cursor) parts.push(`<line x1="${horizonStart.u}" y1="${horizonStart.v}" x2="${cursor.u}" y2="${cursor.v}" stroke="#4fc3f7" stroke-width="${2 * k}" stroke-dasharray="${6 * k} ${4 * k}"/>`);
    parts.push(`<circle cx="${horizonStart.u}" cy="${horizonStart.v}" r="${5 * k}" fill="#4fc3f7" stroke="#000" stroke-width="${k}"/>`);
  }
  if (cursor && (ui.mode === 'paint' || ui.mode === 'erase')) {
    parts.push(`<circle cx="${cursor.u}" cy="${cursor.v}" r="${ui.brush / 2}" fill="none" stroke="${ui.mode === 'erase' ? '#fff' : '#ff2bd6'}" stroke-width="${1.5 * k}"/>`);
  }
  overlay.innerHTML = parts.join('');
  overlay.style.cursor = ui.mode === 'paint' || ui.mode === 'erase' ? 'none' : 'crosshair';

  // readability warning for the selected figure
  const f = scene.figures[sel];
  warnEl.textContent = f && style === 'flat' && Math.abs(f.face) < 35 && Math.abs(f.bodyPitch ?? 0) < 35 && Math.abs(f.bodyRoll ?? 0) < 35 ? '这只正对镜头：纯色版里脸会看不清，建议转开 40° 以上（Q / E）' : '';
};

/** full redraw: 3D, composite, mask preview, overlay */
const refresh = () => {
  if (!bg) return;
  render3d();
  composite();
  drawMaskView();
  drawOverlay();
};

// ---------------------------------------------------------------- history + saving
let undoStack: string[] = [];
let redoStack: string[] = [];
let saveTimer = 0;
const snapshot = () => JSON.stringify(scene);
const saveScene = async (from?: string) => {
  const q = from ? `&from=${encodeURIComponent(from)}` : '';
  const res = await fetch(`/__scene?name=${encodeURIComponent(scene.name)}${q}`, {method: 'POST', body: JSON.stringify(scene, null, 2) + '\n'});
  setStatus(`已自动保存 scenes/${scene.name}.json`);
  return res.text();
};
const saveSoon = () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveScene(), 500);
};
/** a finished edit: one undo step, saved shortly after */
const commit = () => {
  const s = snapshot();
  if (undoStack[undoStack.length - 1] === s) return;
  undoStack.push(s);
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
  saveSoon();
};
const restore = (s: string) => {
  scene = JSON.parse(s);
  if (ui.mode === 'horizon' || ui.mode === 'formation') setMode('place');
  sel = Math.min(sel, scene.figures.length - 1);
  replayMask();
  buildGui();
  refresh();
  saveSoon();
};
const undo = () => {
  if (undoStack.length < 2) return;
  redoStack.push(undoStack.pop()!);
  restore(undoStack[undoStack.length - 1]);
  setStatus('撤销');
};
const redo = () => {
  const s = redoStack.pop();
  if (!s) return;
  undoStack.push(s);
  restore(s);
  setStatus('重做');
};

let statusTimer = 0;
const setStatus = (t: string) => {
  statusEl.textContent = t;
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (statusEl.textContent = ''), 5000);
};

const renderName = () => (style === 'flat' ? `${scene.name}_flat` : scene.name);
const saveRender = async () => {
  refresh();
  const blob = await new Promise<Blob | null>((r) => view.toBlob(r, 'image/png'));
  if (!blob) return '';
  const res = await fetch(`/__save?name=${encodeURIComponent(renderName())}`, {method: 'POST', body: blob});
  const file = await res.text();
  setStatus(`已保存成图 ${file}`);
  return file;
};

// ---------------------------------------------------------------- loading
const listScenes = async (): Promise<string[]> => (await fetch('/__list?dir=scenes')).json();
const listImages = async (): Promise<string[]> => (await fetch('/__list?dir=images')).json();
const fetchScene = async (name: string): Promise<Scene> => (await fetch(`/scenes/${encodeURIComponent(name)}.json?t=${Date.now()}`)).json();

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

const open = async (s: Scene) => {
  if (ui.mode === 'horizon' || ui.mode === 'formation') setMode('place');
  scene = {...newScene(s.name, s.bg), ...s, horizonVisible: s.horizonVisible ?? true, mask: s.mask ?? []};
  scene.figures.forEach((f) => (f.y ??= 0));
  bg = await loadImage(scene.bg);
  W = bg.naturalWidth;
  H = bg.naturalHeight;
  renderer.setSize(W, H, false);
  for (const c of [view, maskview, backLayer, frontLayer, occLayer, maskCanvas]) {
    c.width = W;
    c.height = H;
  }
  overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
  sel = -1;
  undoStack = [snapshot()];
  redoStack = [];
  replayMask();
  layout();
  buildGui();
  refresh();
  document.title = `compose · ${scene.name}`;
  localStorage.setItem('walkling.scene', scene.name);
  const url = new URL(location.href);
  url.searchParams.set('scene', scene.name);
  window.history.replaceState(null, '', url);
};
const load = async (name: string) => open(await fetchScene(name));

const layout = () => {
  const aw = stage.clientWidth - 16;
  const ah = stage.clientHeight - 16;
  const k = Math.min(aw / W, ah / H);
  frame.style.width = `${Math.floor(W * k)}px`;
  frame.style.height = `${Math.floor(H * k)}px`;
  drawOverlay();
};
addEventListener('resize', layout);

// ---------------------------------------------------------------- picker (scenes + screenshots)
const thumbs = new Map<string, Promise<ImageBitmap>>();
let running = 0;
const waiting: (() => void)[] = [];
const thumb = (src: string) => {
  let p = thumbs.get(src);
  if (!p) {
    p = new Promise<void>((go) => (running < 4 ? (running++, go()) : waiting.push(go)))
      .then(() => fetch(src))
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b, {resizeWidth: 320, resizeQuality: 'medium'}))
      .finally(() => {
        const next = waiting.shift();
        if (next) next();
        else running--;
      });
    thumbs.set(src, p);
  }
  return p;
};
const tile = (src: string, caption: string, onPick: () => void) => {
  const item = document.createElement('div');
  item.className = 'item';
  const c = canvas();
  c.width = 320;
  c.height = 200;
  const cap = document.createElement('div');
  cap.textContent = caption;
  item.append(c, cap);
  item.onclick = onPick;
  thumb(src).then(
    (b) => c.getContext('2d')!.drawImage(b, 0, 0, 320, 200),
    () => {},
  );
  return item;
};
const openPicker = async () => {
  picker.innerHTML = '<h3>打开场景</h3><div class="grid" id="pk-scenes"></div><h3>从截图新建场景</h3><div class="grid" id="pk-images"></div>';
  picker.classList.add('open');
  const [names, images] = await Promise.all([listScenes(), listImages()]);
  const scenes = await Promise.all(names.map(fetchScene));
  const gs = $<HTMLDivElement>('pk-scenes');
  const gi = $<HTMLDivElement>('pk-images');
  scenes.forEach((s) =>
    gs.append(
      tile(s.bg, `${s.name} · ${s.figures.length} 只`, () => {
        picker.classList.remove('open');
        open(s);
      }),
    ),
  );
  images.forEach((file) => {
    const used = scenes.filter((s) => s.bg.endsWith(`/${file}`)).length;
    gi.append(
      tile(`/images/${file}`, `${file}${used ? ` · 已有 ${used} 个场景` : ''}`, async () => {
        picker.classList.remove('open');
        const base = `shot_${file
          .replace(/\.\w+$/, '')
          .replace(/_1$/, '')
          .slice(-6)}`;
        let name = base;
        for (let n = 2; names.includes(name); n++) name = `${base}_${n}`;
        await open(newScene(name, `/images/${file}`));
        await saveScene();
        setStatus(`新建场景 ${name}：可按 G 两点设置地平线，再拖框放角色`);
      }),
    );
  });
};

// ---------------------------------------------------------------- GUI
const side = $<HTMLDivElement>('side');
const gui = new GUI({container: side, title: 'Walkling 合成 · 标注'});
gui.add({open: () => openPicker()}, 'open').name('打开 / 新建场景…  (O)');
gui.add({save: () => saveRender()}, 'save').name('保存成图到 renders  (S)');
const styleState = {style};
const styleCtl = gui
  .add(styleState, 'style', {纯色: 'flat', 光影: 'lit'})
  .name('风格  (F)')
  .onChange((v: 'flat' | 'lit') => setStyle(v));
const toolFolder = gui.addFolder('工具');
toolFolder
  .add(ui, 'mode', {'摆角色  (V)': 'place', '两点定地平线  (G)': 'horizon', '放置导入建模': 'formation', '画遮挡  (B)': 'paint', '擦遮挡  (X)': 'erase'})
  .name('模式')
  .onChange(() => setMode(ui.mode))
  .listen();
toolFolder.add(ui, 'brush', 4, 400, 1).name('笔刷大小  ([ ])').listen();
toolFolder.add(ui, 'showMask').name('显示遮挡区域').onChange(() => (drawMaskView(), drawOverlay()));
toolFolder.add(ui, 'showBoxes').name('显示框  (H)').onChange(drawOverlay).listen();
toolFolder.add({undo}, 'undo').name('撤销  (Ctrl+Z)');
toolFolder.add({redo}, 'redo').name('重做  (Ctrl+Shift+Z)');
let sceneFolder = gui.addFolder('场景');
let figFolder = gui.addFolder('角色');
let horizonVisibilityCtl: ReturnType<GUI['add']> | null = null;
let angleControllers: ReturnType<GUI['add']>[] = [];
const importAngles = zeroAngles();
const importFolder = gui.addFolder('导入 Model 建模');
const importError = (message: string) => setStatus('导入失败：' + message);
const angleLabels = {yaw: '水平旋转 Y (°)', pitch: '俯仰视角 X (°)', roll: '画面侧倾 Z (°)'} as const;
for (const k of ['yaw','pitch','roll'] as const) {
  importFolder.add(importAngles, k, 0, 360, 1).name('导入前 · ' + angleLabels[k]).listen();
}
importFolder.add({reset: () => Object.assign(importAngles, zeroAngles())}, 'reset').name('重置导入角度');
const fromLibrary = async (apply: (f: Formation) => void) => {
  try {
    const names = await listFormations();
    if (!names.length) { setStatus('建模库为空，请先在 Model 保存建模'); return; }
    const name = prompt('选择建模名称：\n' + names.join('\n'), names[names.length - 1]);
    if (name === null) return;
    if (!names.includes(name)) throw Error('找不到该建模');
    apply(await loadFormation(name));
  } catch (e) { importError(String(e)); }
};
importFolder.add({load: () => fromLibrary(beginFormation)}, 'load').name('从建模库导入整组');
importFolder.add({load: () => formationFile(beginFormation, importError)}, 'load').name('从 JSON 导入整组');
importFolder.add({load: () => fromLibrary(applySingleFormation)}, 'load').name('应用单人建模到选中角色');
importFolder.add({load: () => formationFile(applySingleFormation, importError)}, 'load').name('从 JSON 应用单人建模');
importFolder.add({cancel: () => { if (ui.mode === 'formation') setMode('place'); }}, 'cancel').name('取消导入 (Esc)');

/** change something the figures are placed against, keeping every figure where its box is on screen */
const keepBoxes = (change: () => void, boxes = live.map((lv) => lv.rect && {...lv.rect})) => {
  change();
  updateCamera();
  scene.figures.forEach((f, i) => {
    const b = boxes[i];
    if (b) solve(f, live[i], b);
  });
  refresh();
};

const buildSceneFolder = () => {
  sceneFolder.destroy();
  sceneFolder = gui.addFolder('场景');
  figFolder.domElement.before(sceneFolder.domElement);
  const meta = {name: scene.name};
  sceneFolder
    .add(meta, 'name')
    .name('名字')
    .onFinishChange((v: string) => {
      const name = v.trim().replace(/[^\w.-]/g, '_');
      if (!name || name === scene.name) return;
      const from = scene.name;
      scene.name = name;
      saveScene(from).then(() => setStatus(`已改名为 ${name}`));
      document.title = `compose · ${name}`;
    });
  const cam = {fov: scene.fov, eye: scene.eye};
  const horizonUi = {visible: scene.horizonVisible !== false};
  horizonVisibilityCtl = sceneFolder.add(horizonUi, 'visible').name('显示地平线')
    .onChange((v: boolean) => {
      scene.horizonVisible = v;
      if (!v && ui.mode === 'horizon') setMode('place');
      drawOverlay();
      commit();
    });
  sceneFolder.add({pick: () => setMode('horizon')}, 'pick').name('两点设置地平线 (G)');
  sceneFolder.add({cancel: () => {
    if (ui.mode === 'horizon') setMode('place');
  }}, 'cancel').name('取消选点 (Esc)');
  sceneFolder.add({clear: () => {
    if (ui.mode === 'horizon') setMode('place');
    if (scene.horizon !== H / 2 || (scene.roll ?? 0) !== 0) {
      keepBoxes(() => {
        scene.horizon = H / 2;
        delete scene.roll;
      });
    }
    scene.horizonVisible = false;
    horizonUi.visible = false;
    horizonVisibilityCtl?.updateDisplay();
    drawOverlay();
    commit();
  }}, 'clear').name('清除地平线（恢复默认）');
  sceneFolder
    .add(cam, 'fov', 30, 100, 1)
    .name('视角 fov')
    .onChange((v: number) => keepBoxes(() => (scene.fov = v)))
    .onFinishChange(commit);
  sceneFolder
    .add(cam, 'eye', 0.3, 6, 0.05)
    .name('镜头高度')
    .onChange((v: number) => keepBoxes(() => (scene.eye = v)))
    .onFinishChange(commit);
  // 背景调色: calm the screenshot so the walklings stand out (grade.ts); saved in the scene once touched
  const gr = gradeOf();
  const gf = sceneFolder.addFolder('背景调色');
  const regraded = () => ((scene.grade = {...gr}), regrade());
  gf.add(gr, 'on').name('开').onChange(regraded).onFinishChange(commit);
  gf.add(gr, 'lift', 0, 60, 1).name('暗部提到').onChange(regraded).onFinishChange(commit);
  gf.add(gr, 'level', 0.4, 1.3, 0.01).name('亮度').onChange(regraded).onFinishChange(commit);
  gf.add(gr, 'sat', 0, 1.3, 0.01).name('饱和度').onChange(regraded).onFinishChange(commit);
  gf.add(
    {
      reset: () => {
        Object.assign(gr, DEFAULT_GRADE);
        delete scene.grade;
        gf.controllersRecursive().forEach((c) => c.updateDisplay());
        regrade();
        commit();
      },
    },
    'reset',
  ).name('恢复默认');
  const lit = sceneFolder.addFolder('光影版的光照').close();
  lit.add(scene.sun, 'az', -180, 180, 1).name('太阳方位').onChange(refresh).onFinishChange(commit);
  lit.add(scene.sun, 'alt', 5, 89, 1).name('太阳高度').onChange(refresh).onFinishChange(commit);
  const extra = {power: scene.sun.power ?? 2.4, shadow: scene.shadow ?? 0.35, hemi: scene.hemi ?? 0.7};
  lit
    .add(extra, 'power', 0, 5, 0.05)
    .name('太阳强度')
    .onChange((v: number) => ((scene.sun.power = v), refresh()))
    .onFinishChange(commit);
  lit
    .add(extra, 'shadow', 0, 1, 0.01)
    .name('影子浓度')
    .onChange((v: number) => ((scene.shadow = v), refresh()))
    .onFinishChange(commit);
  lit
    .add(extra, 'hemi', 0, 2, 0.05)
    .name('环境光')
    .onChange((v: number) => ((scene.hemi = v), refresh()))
    .onFinishChange(commit);
  sceneFolder.add({clear: () => ((scene.mask = []), replayMask(), refresh(), commit())}, 'clear').name('清空遮挡');
};

const poseOptions = () => Object.fromEntries(Object.keys(POSE_LABELS).map((k) => [POSE_LABELS[k], k]));
const propOptions = () => ({无: '', ...Object.fromEntries(Object.entries(PROP_LABELS).map(([k, v]) => [v, k]))});

const buildFigureFolder = () => {
  figFolder.destroy();
  const f = scene.figures[sel];
  figFolder = gui.addFolder(f ? `角色 ${sel + 1}` : '角色（点框选中）');
  angleControllers = [];
  // Always allow manual grouping of legacy imports; membership is explicit, never guessed.
  const grouping = figFolder.addFolder('整组旋转 / 建组');
  const groupMembers = f?.formationId ? scene.figures.filter(x => x.formationId === f.formationId) : [];
  if (f?.formationId && groupMembers.length) {
    const id = f.formationId;
    const angles = {...(scene.formationAngles?.[id] ?? zeroAngles())};
    for (const k of ['yaw','pitch','roll'] as const) {
      const ctl = grouping.add(angles,k,0,360,1).name('整组 · ' + angleLabels[k])
        .onChange((v:number) => {
          const next = {...angles,[k]:v};
          if (!rotateGroup(id,next)) { Object.assign(angles,scene.formationAngles?.[id] ?? zeroAngles()); ctl.updateDisplay(); }
          angleControllers.forEach(c=>c.updateDisplay());
        }).onFinishChange(commit);
    }
    grouping.add({reset:()=>{if(rotateGroup(id,zeroAngles())){Object.assign(angles,zeroAngles());buildFigureFolder();commit();}}},'reset').name('恢复整组初始角度');
    grouping.add({leave:()=>{delete f.formationId;buildFigureFolder();drawOverlay();commit();}},'leave').name('选中角色退出组');
  }
  const manual = grouping.addFolder('手动选择角色建组（旧场景）').close();
  const checks: Record<string,boolean> = {};
  scene.figures.forEach((member,i) => { const key = String(i); checks[key] = i === sel || (!!f?.formationId && member.formationId === f.formationId); manual.add(checks,key).name((i+1)+' · '+member.palette); });
  manual.add({create:()=>{
    const chosen=scene.figures.filter((_,i)=>checks[String(i)]);
    if(!chosen.length){setStatus('请至少勾选一个角色');return;}
    const id=createRotationGroup(chosen);
    select(scene.figures.findIndex(x=>x.formationId===id));commit();setStatus('已创建旋转组');
  }},'create').name('将勾选角色设为一组');
  if (!f) return;
  figFolder
    .add(f, 'pose', poseOptions())
    .name('动作')
    .onChange((v: string) => {
      ui.newPose = v;
      setFigurePose(f, v);
      refresh();
      buildFigureFolder();
      commit();
    });
  if (f.pose === 'walk') {
    f.phase ??= 0;
    figFolder.add(f, 'phase', 0, 1, 0.01).name('走路相位').onChange(refresh).onFinishChange(commit);
  }
  const single = figFolder.addFolder('单人 360° 朝向 / 视角');
  const a = {
    get yaw(){return wrap360(f.face);}, set yaw(v:number){f.face=signedAngle(v);},
    get pitch(){return wrap360(f.bodyPitch??0);}, set pitch(v:number){f.bodyPitch=signedAngle(v);},
    get roll(){return wrap360(f.bodyRoll??0);}, set roll(v:number){f.bodyRoll=signedAngle(v);},
  };
  for (const k of ['yaw','pitch','roll'] as const)
    angleControllers.push(single.add(a,k,0,360,1).name(angleLabels[k]).onChange(refresh).onFinishChange(commit).listen());
  single.add({reset:()=>{f.face=0;f.bodyPitch=0;f.bodyRoll=0;refresh();commit();}},'reset').name('正面 / 重置角度');
  figFolder
    .add({v: !!f.mirror}, 'v')
    .name('左右镜像  (M)')
    .onChange((v: boolean) => {
      f.mirror = v || undefined;
      refresh();
      commit();
    });
  const head = {yaw: f.head?.[0] ?? 0, pitch: f.head?.[1] ?? 0, roll: f.head?.[2] ?? 0};
  const setHead = () => {
    f.head = head.yaw || head.pitch || head.roll ? [head.yaw, head.pitch, head.roll] : undefined;
    refresh();
  };
  figFolder.add(head, 'yaw', -90, 90, 1).name('转头（+ = 它的左边）').onChange(setHead).onFinishChange(commit);
  figFolder.add(head, 'pitch', -45, 45, 1).name('低头 + / 抬头 −').onChange(setHead).onFinishChange(commit);
  figFolder.add(head, 'roll', -45, 45, 1).name('头部侧倾').onChange(setHead).onFinishChange(commit);
  const lean = {v: f.lean ?? 0};
  figFolder
    .add(lean, 'v', -30, 40, 1)
    .name('前倾')
    .onChange((v: number) => ((f.lean = v || undefined), refresh()))
    .onFinishChange(commit);
  // only the five cast walklings; a figure from an older scene keeps its colours (listed as 旧) until changed
  const castOptions: Record<string, string> = Object.fromEntries(Object.keys(CAST).map((k) => [k, k]));
  if (!CAST[f.palette]) castOptions[`（旧）${f.palette}`] = f.palette;
  figFolder.add(f, 'palette', castOptions).name('角色').onChange(() => { delete f.colors; refresh(); }).onFinishChange(commit);
  // walklings hold everything in both hands: one prop at a time, where the pose holds it (in front by default)
  const hold = {v: holdOf(f) ?? ''};
  figFolder
    .add(hold, 'v', propOptions())
    .name('双手拿')
    .onChange((v: string) => {
      setFigureHold(f, v);
      refresh();
      buildFigureFolder();
      commit();
    });
  for (const [k, label] of Object.entries(WEAR_LABELS)) {
    figFolder
      .add({v: !!f.wear?.includes(k)}, 'v')
      .name(`穿戴：${label}`)
      .onChange((v: boolean) => {
        const w = new Set(f.wear ?? []);
        if (v) w.add(k);
        else w.delete(k);
        f.wear = w.size ? Object.keys(WEAR_LABELS).filter((x) => w.has(x)) : undefined;
        refresh();
        commit();
      });
  }
  const sc = {v: f.scale ?? 1};
  figFolder
    .add(sc, 'v', 0.3, 3, 0.01)
    .name('缩放（默认 1）')
    .onChange((v: number) => ((f.scale = v === 1 ? undefined : v), refresh()))
    .onFinishChange(commit);
  figFolder
    .add({v: !!f.front}, 'v')
    .name('站在遮挡物前面')
    .onChange((v: boolean) => {
      f.front = v || undefined;
      refresh();
      commit();
    });
  figFolder.add({dup: duplicate}, 'dup').name('复制  (D)');
  figFolder.add({del: remove}, 'del').name('删除  (Delete)');
};

const buildGui = () => {
  buildSceneFolder();
  buildFigureFolder();
  styleState.style = style;
  styleCtl.updateDisplay();
};

const setStyle = (v: 'flat' | 'lit') => {
  if (v === style) return;
  style = v;
  styleState.style = v;
  styleCtl.updateDisplay();
  refresh();
  setStatus(v === 'flat' ? '纯色' : '光影');
};
const HINTS = {
  place: '空白处拖框 = 新角色（框住整只）· 拖框 = 沿地面移动，Alt+拖 = 保持大小移动 · 拖角 = 改大小 · Q/E 转身 · M 镜像 · D 复制 · Del 删除 · Tab 切换 · H 隐藏框',
  horizon: '在画面上依次点击两个点确定地平线 · Esc 取消 · V 返回摆角色',
  formation: '拖出整组建模的目标范围（框高决定距离） · Esc 取消 · 导入后每个角色仍可独立编辑',
  paint: '涂出挡在角色前面的东西（栏杆、桌子…）· [ ] 笔刷大小 · X 擦除 · V 回到摆角色',
  erase: '擦掉多涂的遮挡 · [ ] 笔刷大小 · B 画遮挡 · V 回到摆角色',
};
const setMode = (m: typeof ui.mode) => {
  horizonStart = null;
  cursor = null;
  if (m === 'formation' && !pendingFormation) {
    setStatus('请先从右侧导入 Model 建模');
    m = 'place';
  }
  if (m !== 'formation' && pendingFormation) {
    pendingFormation = null;
    if (drag?.kind === 'new') { drag = null; drawing = null; }
  }
  ui.mode = m;
  hintEl.textContent = HINTS[m];
  drawMaskView();
  drawOverlay();
};

const select = (i: number) => {
  sel = i;
  buildFigureFolder();
  drawOverlay();
};

/** a new figure is the first cast walkling not yet in the scene */
const palettes = Object.keys(CAST);
const nextPalette = () => {
  const used = new Set(scene.figures.map((f) => f.palette));
  return palettes.find((p) => !used.has(p)) ?? palettes[scene.figures.length % palettes.length];
};

const duplicate = () => {
  const f = scene.figures[sel];
  if (!f) return;
  const r = live[sel].rect;
  const copy: Figure = JSON.parse(JSON.stringify(f));
  delete copy.formationId;
  if (!copy.colors) copy.palette = nextPalette();
  scene.figures.push(copy);
  syncLive();
  if (r) {
    const w = r.r - r.l;
    solve(copy, live[live.length - 1], {l: r.l + w * 1.1, r: r.r + w * 1.1, t: r.t, b: r.b});
  }
  select(scene.figures.length - 1);
  refresh();
  commit();
};
const remove = () => {
  if (sel < 0) return;
  scene.figures.splice(sel, 1);
  select(Math.min(sel, scene.figures.length - 1));
  refresh();
  commit();
};

// ---------------------------------------------------------------- formation import
function beginFormation(f: Formation) {
  if (!bg) { setStatus('请先打开或新建背景场景'); return; }
  pendingFormation = parseFormation(f);
  setMode('formation');
  setStatus('已选择 ' + f.name + '（' + f.figures.length + ' 人），请拖框放置整组');
}
function applySingleFormation(input: Formation) {
  const f = scene.figures[sel];
  if (!bg || !f) throw Error('请先选中场景里的一个角色');
  const model = parseFormation(input);
  if (model.figures.length !== 1) throw Error('请使用仅含一个角色的建模');
  const src = clone(model.figures[0]);
  // Replace the editable model/pose while retaining the scene placement, facing and occlusion layer.
  const replacement = {...src, at: [...f.at] as [number, number], y: f.y, face: f.face, bodyPitch: f.bodyPitch, bodyRoll: f.bodyRoll, formationId: f.formationId, front: f.front};
  scene.figures[sel] = replacement;
  setMode('place');
  refresh();
  buildFigureFolder();
  commit();
}
function createRotationGroup(figures: Figure[], angles = zeroAngles()) {
  const id = 'group_' + crypto.randomUUID();
  (scene.formationAngles ??= {})[id] = {...angles};
  figures.forEach(f=>f.formationId=id);
  return id;
}

/** Rotate about the centre of the sampled model geometry, not the origin of the screenshot. */
function rotateGroup(id: string, angles: Angles): boolean {
  if (!bg || ![angles.yaw,angles.pitch,angles.roll].every(Number.isFinite)) return false;
  const members = scene.figures.map((f,i)=>({f,i})).filter(x=>x.f.formationId===id);
  if (!members.length) return false;
  const pivot = new THREE.Vector3();
  for (const {f,i} of members) {
    const pts = live[i]?.pts;
    const centre = new THREE.Vector3();
    if (pts?.length) {
      // Mean of local surface samples is rotation-equivariant, so repeated turns do not drift.
      for(let k=0;k<pts.length;k+=3) centre.add(new THREE.Vector3(pts[k],pts[k+1],pts[k+2]));
      centre.multiplyScalar((f.scale??1)/(pts.length/3)).applyQuaternion(sceneRotation(f));
    }
    pivot.add(positionOf(f).add(centre));
  }
  pivot.divideScalar(members.length);
  const before = scene.formationAngles?.[id] ?? zeroAngles();
  const next = rotateSceneFigures(members.map(m=>m.f),pivot,before,angles);
  // Do not send a large foreground model through the near plane of the fixed camera.
  if (next.some((f,i)=>!rectOf(f,live[members[i].i]))) {
    setStatus('当前距离太近，旋转会使模型穿过镜头；请先移远'); return false;
  }
  next.forEach((f,i)=>Object.assign(members[i].f,f));
  (scene.formationAngles??={})[id] = {...angles};
  refresh();
  return true;
}

function placeFormation(input: Formation, box: Rect, angles: Angles = zeroAngles()): Figure[] {
  if (!bg) throw Error('No background');
  const formation = parseFormation(input);
  const models = formation.figures;
  // Re-centre the formation at its mean horizontal origin and lowest actor floor.
  // The model is stored facing +Z; orient the whole group towards the scene camera.
  const cx = models.reduce((sum, f) => sum + f.at[0], 0) / models.length;
  const cz = models.reduce((sum, f) => sum + f.at[1], 0) / models.length;
  const cy = Math.min(...models.map(f => f.y));
  const points: number[] = [];
  const groupQ = rotation(angles);
  for (const f of models) {
    const w = new Walkling(figureParams(f));
    try {
      const pts = samplePoints(w.group);
      const q = figureRotation(f);
      const offset = new THREE.Vector3(f.at[0]-cx,f.y-cy,f.at[1]-cz);
      const v = new THREE.Vector3();
      for (let i = 0; i < pts.length; i += 3) {
        v.set(pts[i],pts[i+1],pts[i+2]).multiplyScalar(f.scale??1).applyQuaternion(q).add(offset).applyQuaternion(groupQ);
        points.push(v.x,v.y,v.z);
      }
    } finally { w.dispose(); }
  }
  if (!points.length || points.some(p => !Number.isFinite(p))) throw Error('Invalid geometry');
  const pts = new Float32Array(points);
  // Fit a single combined bounding volume, never independently resize/reposition its actors.
  const root: Figure = {palette: models[0].palette, pose: 'stand', at: [0,-4], y: 0, face: 0};
  solve(root, {pts}, box);
  const rootQ = sceneRotation(root);
  const projected = rectAt(pts, root.at[0], root.y, root.at[1], rootQ, 1);
  if (!projected || Math.abs((projected.b - projected.t) - (box.b - box.t)) > Math.max(12, (box.b - box.t) * 0.12))
    throw Error('无法将整组安全放入该范围，请尝试更大的距离或调整拖框');
  const figures = models.map(f => {
    const p = new THREE.Vector3(f.at[0]-cx,f.y-cy,f.at[1]-cz).applyQuaternion(groupQ).applyQuaternion(rootQ).add(positionOf(root));
    const next: Figure = {...clone(f), at: [p.x,p.z], y:p.y};
    const q = rootQ.clone().multiply(groupQ).multiply(figureRotation(f));
    setFigureRotation(next,q,yawToCamera(next.at));
    return next;
  });
  const first = scene.figures.length;
  createRotationGroup(figures,angles);
  scene.figures.push(...figures);
  refresh();
  select(first);
  commit();
  return figures;
}

// ---------------------------------------------------------------- pointer
type Drag =
  | {kind: 'new'; u0: number; v0: number}
  | {kind: 'move'; i: number; p0: Pt; y: number; anchor: Pt; rect: Rect}
  | {kind: 'resize'; i: number; corner: number; rect: Rect}
  | {kind: 'paint'; stroke: Stroke};
let drag: Drag | null = null;

const toImage = (e: PointerEvent): Pt => {
  const r = overlay.getBoundingClientRect();
  return {u: ((e.clientX - r.left) / r.width) * W, v: ((e.clientY - r.top) / r.height) * H};
};
const near = () => (10 * W) / Math.max(1, frame.clientWidth);

const hitCorner = (p: Pt) => {
  const r = live[sel]?.rect;
  if (!r || !ui.showBoxes) return -1;
  const cs = [
    [r.l, r.t],
    [r.r, r.t],
    [r.r, r.b],
    [r.l, r.b],
  ];
  return cs.findIndex(([x, y]) => Math.abs(p.u - x) < near() && Math.abs(p.v - y) < near());
};
/** the figure under p; where boxes overlap, the one nearest the camera */
const hitFigure = (p: Pt) => {
  let best = -1;
  let bestD = Infinity;
  scene.figures.forEach((f, i) => {
    const r = live[i]?.rect;
    if (!r || p.u < r.l || p.u > r.r || p.v < r.t || p.v > r.b) return;
    const d = Math.hypot(f.at[0], f.at[1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
};

overlay.addEventListener('pointerdown', (e) => {
  if (!bg || e.button !== 0) return;
  const p = toImage(e);
  if (ui.mode === 'horizon') {
    if (!horizonStart) {
      horizonStart = p;
      cursor = p;
      setStatus('已选第一个点，请点击第二个点');
      drawOverlay();
      return;
    }
    const calibration = horizonFromPoints(horizonStart, p, W, near());
    if (!calibration) {
      setStatus('两个点的水平距离太小或地平线过陡，请重新选择第二点');
      return;
    }
    keepBoxes(() => {
      scene.horizon = calibration.horizon;
      scene.roll = calibration.roll;
      scene.horizonVisible = true;
    });
    horizonVisibilityCtl?.setValue(true);
    setMode('place');
    commit();
    setStatus('地平线已设置');
    return;
  }
  overlay.setPointerCapture(e.pointerId);
  if (ui.mode === 'formation') {
    drag = {kind: 'new', u0: p.u, v0: p.v};
    drawing = {l: p.u, t: p.v, r: p.u, b: p.v};
    return;
  }
  if (ui.mode !== 'place') {
    const stroke: Stroke = {size: ui.brush, pts: [[round(p.u, 10), round(p.v, 10)]], ...(ui.mode === 'erase' ? {erase: true} : {})};
    scene.mask.push(stroke);
    drawStroke(maskCanvas.getContext('2d')!, stroke);
    composite();
    drawMaskView();
    drag = {kind: 'paint', stroke};
    return;
  }
  const corner = hitCorner(p);
  if (corner >= 0) {
    drag = {kind: 'resize', i: sel, corner, rect: {...live[sel].rect!}};
    return;
  }
  const i = hitFigure(p);
  if (i >= 0) {
    select(i);
    const f = scene.figures[i];
    project(f.at[0], f.y, f.at[1], tmp);
    drag = {kind: 'move', i, p0: p, y: f.y, anchor: {...tmp}, rect: {...live[i].rect!}};
    return;
  }
  drag = {kind: 'new', u0: p.u, v0: p.v};
  drawing = {l: p.u, t: p.v, r: p.u, b: p.v};
});

overlay.addEventListener('pointermove', (e) => {
  if (!bg) return;
  const p = toImage(e);
  cursor = p;
  if (!drag) {
    if (ui.mode !== 'place') drawOverlay();
    else overlay.style.cursor = hitCorner(p) >= 0 ? 'nwse-resize' : hitFigure(p) >= 0 ? 'move' : 'crosshair';
    return;
  }
  if (drag.kind === 'paint') {
    const pts = drag.stroke.pts;
    const last = pts[pts.length - 1];
    if (Math.hypot(p.u - last[0], p.v - last[1]) < 2) return;
    pts.push([round(p.u, 10), round(p.v, 10)]);
    drawStroke(maskCanvas.getContext('2d')!, drag.stroke, pts.length - 1);
    composite();
    drawMaskView();
    drawOverlay();
    return;
  }
  if (drag.kind === 'new') {
    drawing = {l: drag.u0, t: drag.v0, r: p.u, b: p.v};
    drawOverlay();
    return;
  }
  if (drag.kind === 'move') {
    const f = scene.figures[drag.i];
    const du = p.u - drag.p0.u;
    const dv = p.v - drag.p0.v;
    if (e.altKey) {
      // keep its size on screen: same distance, the floor under it moves up / down
      const r = drag.rect;
      solve(f, live[drag.i], {l: r.l + du, r: r.r + du, t: r.t + dv, b: r.b + dv});
    } else {
      // slide along its own floor
      const ray = rayDir(drag.anchor.u + du, drag.anchor.v + dv);
      const t = (drag.y - scene.eye) / ray.y;
      if (t > 0 && t < 500) f.at = [round(ray.x * t), round(ray.z * t)];
      f.y = drag.y;
    }
    refresh();
    return;
  }
  if (drag.kind === 'resize') {
    const r = {...drag.rect};
    if (drag.corner === 0 || drag.corner === 3) r.l = p.u;
    else r.r = p.u;
    if (drag.corner < 2) r.t = p.v;
    else r.b = p.v;
    const box = {l: Math.min(r.l, r.r), r: Math.max(r.l, r.r), t: Math.min(r.t, r.b), b: Math.max(r.t, r.b)};
    if (box.b - box.t > 6) solve(scene.figures[drag.i], live[drag.i], box);
    refresh();
  }
});

const endDrag = () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === 'new' && drawing) {
    const box = {l: Math.min(drawing.l, drawing.r), r: Math.max(drawing.l, drawing.r), t: Math.min(drawing.t, drawing.b), b: Math.max(drawing.t, drawing.b)};
    drawing = null;
    if (box.b - box.t < near() * 1.5) {
      if (ui.mode !== 'formation') select(-1); // a click on empty space
      return;
    }
    if (ui.mode === 'formation' && pendingFormation) {
      const f = pendingFormation;
      try {
        const figures = placeFormation(f, box, {...importAngles});
        setMode('place');
        setStatus('已导入建模 ' + f.name + '（' + figures.length + ' 人）');
      } catch (e) { importError(String(e)); drawOverlay(); }
      return;
    }
    addFigure(box);
    return;
  }
  drawOverlay();
  commit();
};
overlay.addEventListener('pointerup', endDrag);
overlay.addEventListener('pointercancel', () => {
  if (drag?.kind === 'new') { drag = null; drawing = null; drawOverlay(); }
  else endDrag();
});
overlay.addEventListener('pointerleave', () => {
  cursor = null;
  if (!drag) drawOverlay();
});

/** a new figure filling box, turned towards the middle of the frame */
const addFigure = (box: Rect, init: Partial<Figure> = {}) => {
  const centre = (box.l + box.r) / 2;
  const f: Figure = {palette: nextPalette(), pose: ui.newPose, at: [0, -4], y: 0, face: centre < W / 2 ? 40 : -40, ...init};
  if (f.hold === undefined && POSE_PROPS[f.pose]) f.hold = POSE_PROPS[f.pose];
  scene.figures.push(f);
  syncLive();
  solve(f, live[live.length - 1], box);
  select(scene.figures.length - 1);
  refresh();
  commit();
  return f;
};

// ---------------------------------------------------------------- keys
addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  const k = e.key.toLowerCase();
  const f = scene.figures[sel];
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'escape') {
    if (picker.classList.contains('open')) picker.classList.remove('open');
    else if (ui.mode === 'horizon' || ui.mode === 'formation') setMode('place');
    else select(-1);
  } else if (k === 'o') openPicker();
  else if (k === 's') saveRender();
  else if (k === 'f') setStyle(style === 'flat' ? 'lit' : 'flat');
  else if (k === 'v') setMode('place');
  else if (k === 'g') setMode(ui.mode === 'horizon' ? 'place' : 'horizon');
  else if (k === 'b') setMode('paint');
  else if (k === 'x') setMode('erase');
  else if (k === '[') ((ui.brush = Math.max(4, Math.round(ui.brush / 1.25))), drawOverlay());
  else if (k === ']') ((ui.brush = Math.min(400, Math.round(ui.brush * 1.25))), drawOverlay());
  else if (k === 'h') ((ui.showBoxes = !ui.showBoxes), drawOverlay());
  else if (k === 'tab') {
    e.preventDefault();
    if (scene.figures.length) select((sel + (e.shiftKey ? -1 : 1) + scene.figures.length) % scene.figures.length);
  } else if (f && (k === 'q' || k === 'e')) {
    f.face = ((((f.face + (k === 'e' ? 15 : -15)) % 360) + 540) % 360) - 180;
    refresh();
    commit();
  } else if (f && k === 'm') {
    f.mirror = !f.mirror || undefined;
    buildFigureFolder();
    refresh();
    commit();
  } else if (f && k === 'd') duplicate();
  else if (f && (k === 'delete' || k === 'backspace')) remove();
});

// ---------------------------------------------------------------- pose check + batch export (debug handle)
/** pose check: the named presets side by side on a plain backdrop, turned az deg (0 = facing the camera); az and
 * hold may be given per figure ('' = nothing in the hands; left out = the pose's own prop) */
const gallery = (names: string[], az: number | number[] = 35, hold?: string | string[], wear?: string[]) => {
  const group = new THREE.Group();
  const pals = Object.keys(CAST);
  const temp = names.map((n, i) => {
    const w = new Walkling({
      pose: poseOf({palette: '', pose: n, at: [0, 0], y: 0, face: 0}),
      colors: {...CAST[pals[i % pals.length]], eye: '#f6f4ee', pupil: '#0c0c0c'},
      flat: style === 'flat',
      hold: (Array.isArray(hold) ? hold[i] : hold) ?? POSE_PROPS[n],
      wear,
    });
    // far enough back that the row fits the frame width (fov 30)
    const dist = Math.max(4.5, (names.length * 2.1) / (2 * Math.tan(deg(15)) * (W / H)) + 1);
    w.group.position.set((i - (names.length - 1) / 2) * 2.1, 0, -dist);
    w.group.rotation.y = deg(Array.isArray(az) ? az[i] : az);
    group.add(w.group);
    return w;
  });
  cast.visible = false;
  three.add(group);
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.05, 100);
  cam.position.set(0, 1.0, 0);
  cam.rotation.set(-0.03, 0, 0);
  cam.updateMatrixWorld();
  sun.position.set(-3, 8, -2);
  sun.target.position.set(0, 0, -7);
  Object.assign(sun.shadow.camera, {left: -8, right: 8, top: 8, bottom: -8, near: 0.1, far: 30});
  sun.shadow.camera.updateProjectionMatrix();
  renderer.render(three, cam);
  ctx.fillStyle = '#8fb8e6';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(renderer.domElement, 0, 0);
  mctx.clearRect(0, 0, W, H);
  overlay.innerHTML = '';
  three.remove(group);
  temp.forEach((w) => w.dispose());
  cast.visible = true;
};

/** export every scene in one style */
const exportAll = async (v: 'flat' | 'lit' = style) => {
  const keep = scene.name;
  setStyle(v);
  const out: string[] = [];
  for (const n of await listScenes()) {
    await load(n);
    out.push(await saveRender());
  }
  await load(keep);
  return out;
};

Object.assign(window, {
  __cmp: {
    THREE,
    three,
    camera,
    renderer,
    get scene() {
      return scene;
    },
    get live() {
      return live;
    },
    get sel() {
      return sel;
    },
    load,
    open,
    refresh,
    addFigure,
    beginFormation, placeFormation, applySingleFormation, rotateGroup, createRotationGroup, importAngles,
    solve: (i: number, box: Rect) => (solve(scene.figures[i], live[i], box), refresh()),
    select,
    commit,
    undo,
    redo,
    save: saveRender,
    saveScene,
    exportAll,
    gallery,
    setStyle,
    setMode,
    /** the separate layers (background, figures behind / in front of the mask, the mask), for checking colours */
    layers: () => ({bg, back: backLayer, front: frontLayer, mask: maskCanvas, W, H}),
  },
});

// ---------------------------------------------------------------- start
setMode('place');
(async () => {
  const names = await listScenes();
  const want = new URLSearchParams(location.search).get('scene') ?? localStorage.getItem('walkling.scene') ?? names[0];
  if (want && names.includes(want)) await load(want);
  else openPicker();
})();
