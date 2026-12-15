import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import GUI from 'lil-gui';
import {CAST, paletteOf, Walkling} from './walkling';
import {holdOf, newScene, poseOf, POSE_LABELS, yawToCamera, type Figure, type Scene, type Stroke} from './scene';
import {POSE_PROPS, PROP_LABELS, WEAR_LABELS} from './props';
import {DEFAULT_GRADE, makeGrader, type BgGrade} from './grade';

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
  mode: 'place' as 'place' | 'paint' | 'erase',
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
  const pitch = Math.atan(((H / 2 - scene.horizon) / (H / 2)) * Math.tan(deg(scene.fov) / 2));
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
const rectAt = (pts: Float32Array, x: number, y: number, z: number, yaw: number, s: number): Rect | null => {
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const lx = pts[i];
    const lz = pts[i + 2];
    if (!project(x + s * (c * lx + sn * lz), y + s * pts[i + 1], z + s * (-sn * lx + c * lz), tmp)) return null;
    if (tmp.u < l) l = tmp.u;
    if (tmp.u > r) r = tmp.u;
    if (tmp.v < t) t = tmp.v;
    if (tmp.v > b) b = tmp.v;
  }
  return {l, t, r, b};
};
const worldYaw = (f: Figure) => deg(yawToCamera(f.at) + f.face);
const rectOf = (f: Figure, lv: Live) => rectAt(lv.pts, f.at[0], f.y, f.at[1], worldYaw(f), f.scale ?? 1);

/**
 * Place a figure so its screen rect fills box: how tall it is on screen sets its distance, where its bottom is
 * sets the height of its floor, the box's middle sets the sideways position.
 */
const solve = (f: Figure, lv: Live, box: Rect) => {
  const s = f.scale ?? 1;
  const uc = (box.l + box.r) / 2;
  const want = Math.max(4, box.b - box.t);
  // rays through the horizon row are level: this one gives the figure's bearing
  const d = rayDir(uc, scene.horizon);
  d.y = 0;
  d.normalize();
  const place = (D: number, off: number) => {
    const X = d.x * D - d.z * off;
    const Z = d.z * D + d.x * off;
    const yaw = deg(yawToCamera([X, Z]) + f.face);
    // floor height that puts the rect's bottom on the box's bottom (searched within ~75 deg of level)
    let lo = scene.eye - D * 4;
    let hi = scene.eye + D * 4;
    let rect: Rect | null = null;
    let y = 0;
    for (let i = 0; i < 34; i++) {
      y = (lo + hi) / 2;
      rect = rectAt(lv.pts, X, y, Z, yaw, s);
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
const figureKey = (f: Figure) => JSON.stringify([f.pose, f.phase, f.mirror, f.head, f.lean, f.palette, f.hold, f.wear, style]);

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

const buildLive = (f: Figure, lv?: Live): Live => {
  const params = {
    pose: poseOf(f),
    colors: {...paletteOf(f.palette), eye: '#f6f4ee', pupil: '#0c0c0c'},
    roughness: 0.62,
    flat: style === 'flat',
    hold: holdOf(f),
    wear: f.wear,
  };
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
    g.rotation.set(0, worldYaw(f), 0);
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
  if (ui.mode === 'place' && !ui.showMask) return;
  mctx.globalCompositeOperation = 'source-over';
  mctx.fillStyle = '#ff2bd6';
  mctx.fillRect(0, 0, W, H);
  mctx.globalCompositeOperation = 'destination-in';
  mctx.drawImage(maskCanvas, 0, 0);
  mctx.globalCompositeOperation = 'source-over';
};

let drawing: Rect | null = null;
let cursor: {u: number; v: number} | null = null;
const drawOverlay = () => {
  const k = W / Math.max(1, frame.clientWidth); // image px per screen px
  const parts: string[] = [];
  const label = (x: number, y: number, text: string, fill: string) =>
    `<text x="${x}" y="${y}" font-size="${13 * k}" font-family="system-ui,sans-serif" fill="${fill}" stroke="#000" stroke-width="${3 * k}" paint-order="stroke">${text}</text>`;
  if (ui.showBoxes) {
    const h = scene.horizon;
    parts.push(`<line x1="0" x2="${W}" y1="${h}" y2="${h}" stroke="#4fc3f7" stroke-width="${1.5 * k}" stroke-dasharray="${10 * k} ${7 * k}"/>`);
    parts.push(label(6 * k, h - 5 * k, '地平线（拖动调整）', '#4fc3f7'));
    scene.figures.forEach((f, i) => {
      const r = live[i]?.rect;
      if (!r) return;
      const on = i === sel;
      const col = on ? '#ffd84a' : 'rgba(255,255,255,0.75)';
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
  if (cursor && ui.mode !== 'place') {
    parts.push(`<circle cx="${cursor.u}" cy="${cursor.v}" r="${ui.brush / 2}" fill="none" stroke="${ui.mode === 'erase' ? '#fff' : '#ff2bd6'}" stroke-width="${1.5 * k}"/>`);
  }
  overlay.innerHTML = parts.join('');
  overlay.style.cursor = ui.mode === 'place' ? 'crosshair' : 'none';

  // readability warning for the selected figure
  const f = scene.figures[sel];
  warnEl.textContent = f && style === 'flat' && Math.abs(f.face) < 35 ? '这只正对镜头：纯色版里脸会看不清，建议转开 40° 以上（Q / E）' : '';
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
  scene = {...newScene(s.name, s.bg), ...s, mask: s.mask ?? []};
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
        setStatus(`新建场景 ${name}：先把蓝色虚线拖到画面里地面消失的高度，再拖框放角色`);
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
  .add(ui, 'mode', {'摆角色  (V)': 'place', '画遮挡  (B)': 'paint', '擦遮挡  (X)': 'erase'})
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
let horizonCtl: ReturnType<GUI['add']> | null = null;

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
  const cam = {horizon: scene.horizon, fov: scene.fov, eye: scene.eye};
  horizonCtl = sceneFolder
    .add(cam, 'horizon', -H, 2 * H, 1)
    .name('地平线 (px)')
    .onChange((v: number) => keepBoxes(() => (scene.horizon = v)))
    .onFinishChange(commit);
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
  if (!f) return;
  figFolder
    .add(f, 'pose', poseOptions())
    .name('动作')
    .onChange(() => {
      ui.newPose = f.pose;
      // a pose made for a prop puts it in the hand
      const want = POSE_PROPS[f.pose];
      if (want) f.hold = want;
      refresh();
      buildFigureFolder();
    })
    .onFinishChange(commit);
  if (f.pose === 'walk') {
    f.phase ??= 0;
    figFolder.add(f, 'phase', 0, 1, 0.01).name('走路相位').onChange(refresh).onFinishChange(commit);
  }
  figFolder.add(f, 'face', -180, 180, 1).name('朝向（0 = 正对镜头）').onChange(refresh).onFinishChange(commit).listen();
  figFolder
    .add({v: !!f.mirror}, 'v')
    .name('左右镜像  (M)')
    .onChange((v: boolean) => {
      f.mirror = v || undefined;
      refresh();
      commit();
    });
  const head = {yaw: f.head?.[0] ?? 0, pitch: f.head?.[1] ?? 0};
  const setHead = () => {
    f.head = head.yaw || head.pitch ? [head.yaw, head.pitch] : undefined;
    refresh();
  };
  figFolder.add(head, 'yaw', -90, 90, 1).name('转头（+ = 它的左边）').onChange(setHead).onFinishChange(commit);
  figFolder.add(head, 'pitch', -45, 45, 1).name('低头 + / 抬头 −').onChange(setHead).onFinishChange(commit);
  const lean = {v: f.lean ?? 0};
  figFolder
    .add(lean, 'v', -30, 40, 1)
    .name('前倾')
    .onChange((v: number) => ((f.lean = v || undefined), refresh()))
    .onFinishChange(commit);
  // only the five cast walklings; a figure from an older scene keeps its colours (listed as 旧) until changed
  const castOptions: Record<string, string> = Object.fromEntries(Object.keys(CAST).map((k) => [k, k]));
  if (!CAST[f.palette]) castOptions[`（旧）${f.palette}`] = f.palette;
  figFolder.add(f, 'palette', castOptions).name('角色').onChange(refresh).onFinishChange(commit);
  // walklings hold everything in both hands: one prop at a time, where the pose holds it (in front by default)
  const hold = {v: holdOf(f) ?? ''};
  figFolder
    .add(hold, 'v', propOptions())
    .name('双手拿')
    .onChange((v: string) => {
      f.hold = v || undefined;
      refresh();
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
  paint: '涂出挡在角色前面的东西（栏杆、桌子…）· [ ] 笔刷大小 · X 擦除 · V 回到摆角色',
  erase: '擦掉多涂的遮挡 · [ ] 笔刷大小 · B 画遮挡 · V 回到摆角色',
};
const setMode = (m: typeof ui.mode) => {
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
  copy.palette = nextPalette();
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

// ---------------------------------------------------------------- pointer
type Pt = {u: number; v: number};
type Drag =
  | {kind: 'new'; u0: number; v0: number}
  | {kind: 'move'; i: number; p0: Pt; y: number; anchor: Pt; rect: Rect}
  | {kind: 'resize'; i: number; corner: number; rect: Rect}
  | {kind: 'horizon'; boxes: (Rect | null)[]; v0: number; h0: number}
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
const onHorizon = (p: Pt) => ui.showBoxes && Math.abs(p.v - scene.horizon) < near();

overlay.addEventListener('pointerdown', (e) => {
  if (!bg || e.button !== 0) return;
  overlay.setPointerCapture(e.pointerId);
  const p = toImage(e);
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
  if (onHorizon(p)) {
    drag = {kind: 'horizon', boxes: live.map((lv) => lv.rect && {...lv.rect}), v0: p.v, h0: scene.horizon};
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
    else overlay.style.cursor = hitCorner(p) >= 0 ? 'nwse-resize' : hitFigure(p) >= 0 ? 'move' : onHorizon(p) ? 'ns-resize' : 'crosshair';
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
  if (drag.kind === 'horizon') {
    const h = Math.round(drag.h0 + p.v - drag.v0);
    keepBoxes(() => (scene.horizon = h), drag.boxes);
    horizonCtl?.setValue(h);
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
      select(-1); // a click on empty space
      return;
    }
    addFigure(box);
    return;
  }
  drawOverlay();
  commit();
};
overlay.addEventListener('pointerup', endDrag);
overlay.addEventListener('pointercancel', endDrag);
overlay.addEventListener('pointerleave', () => {
  cursor = null;
  if (!drag) drawOverlay();
});

/** a new figure filling box, turned towards the middle of the frame */
const addFigure = (box: Rect, init: Partial<Figure> = {}) => {
  const centre = (box.l + box.r) / 2;
  const f: Figure = {palette: nextPalette(), pose: ui.newPose, at: [0, -4], y: 0, face: centre < W / 2 ? 40 : -40, ...init};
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
    else select(-1);
  } else if (k === 'o') openPicker();
  else if (k === 's') saveRender();
  else if (k === 'f') setStyle(style === 'flat' ? 'lit' : 'flat');
  else if (k === 'v') setMode('place');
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
