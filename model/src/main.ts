import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import GUI from 'lil-gui';
import {CAST, DEFAULT_SHAPE, PALETTES, paletteOf, POSES, Walkling, walkPose, type WalklingShape} from './walkling';

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true, alpha: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
// Neutral keeps the flat plastic colours saturated (AgX washed the orange out to salmon)
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 200);
camera.position.set(2.2, 1.3, 3.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.6, 0);
controls.enableDamping = true;
controls.update();

// sun: soft, from the front-left and above, like the late-morning stills
const sun = new THREE.DirectionalLight('#fff4e0', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 4;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.01;
Object.assign(sun.shadow.camera, {left: -3, right: 3, top: 3, bottom: -3, near: 0.1, far: 20});
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight('#bcd6ff', '#7a6a4a', 0.7);
scene.add(hemi);

const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({color: '#b9c24a', roughness: 0.9}));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const SCENES: Record<string, {sky: string; ground: string}> = {
  'bridge (yellow-green)': {sky: '#86b6e8', ground: '#a9b23e'},
  studio: {sky: '#d9d6d0', ground: '#cfcbc3'},
  sand: {sky: '#8fbbe6', ground: '#d8c3a0'},
  rock: {sky: '#8fbbe6', ground: '#9a8670'},
};

// ---------------------------------------------------------------- state
const state = {
  pose: 'stand',
  animate: false,
  speed: 1,
  palette: 'orange / blue / sage',
  head: PALETTES['orange / blue / sage'].head,
  thorax: PALETTES['orange / blue / sage'].thorax,
  abdomen: PALETTES['orange / blue / sage'].abdomen,
  roughness: 0.62,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  lean: 0,
  scene: 'bridge (yellow-green)',
  lineup: false,
  sunAz: 35,
  sunAlt: 50,
  sunPower: 2.6,
  env: 0.55,
  exposure: 1.0,
  transparent: false,
  shape: {...DEFAULT_SHAPE} as WalklingShape,
};

const hero = new Walkling();
scene.add(hero.group);

// a group like the official bridge still: different palettes and poses around the hero
const lineup = new THREE.Group();
scene.add(lineup);
const lineupSpec: Array<{palette: string; pose: string; pos: [number, number]; yaw: number}> = [
  {palette: 'blue / red / yellow', pose: 'cheer', pos: [-0.75, -0.55], yaw: 25},
  {palette: 'green / red / black', pose: 'wave', pos: [0.7, -0.6], yaw: -20},
  {palette: 'yellow / grey / crimson', pose: 'sit', pos: [0.95, 0.35], yaw: -35},
  {palette: 'maroon / mustard / blue', pose: 'point', pos: [-1.1, 0.55], yaw: 5},
];
const others = lineupSpec.map((spec) => {
  const w = new Walkling();
  w.group.position.set(spec.pos[0], 0, spec.pos[1]);
  w.group.rotation.y = THREE.MathUtils.degToRad(spec.yaw);
  lineup.add(w.group);
  return {w, spec};
});

const posed = (name: string, t = 0) => {
  const p = name === 'walk' ? walkPose(t) : POSES[name]();
  return p;
};

const rebuild = (t = 0) => {
  const pose = posed(state.pose, t);
  pose.headYaw += state.headYaw;
  pose.headPitch += state.headPitch;
  pose.headRoll += state.headRoll;
  pose.lean += state.lean;
  hero.set({
    shape: state.shape,
    pose,
    roughness: state.roughness,
    colors: {head: state.head, thorax: state.thorax, abdomen: state.abdomen, eye: '#f6f4ee', pupil: '#0c0c0c'},
  });
};

const rebuildLineup = () => {
  lineup.visible = state.lineup;
  if (!state.lineup) return;
  for (const {w, spec} of others) {
    w.set({
      shape: state.shape,
      pose: posed(spec.pose),
      roughness: state.roughness,
      colors: {...PALETTES[spec.palette], eye: '#f6f4ee', pupil: '#0c0c0c'},
    });
  }
};

const applyLight = () => {
  const az = THREE.MathUtils.degToRad(state.sunAz);
  const alt = THREE.MathUtils.degToRad(state.sunAlt);
  sun.position.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt)).multiplyScalar(8);
  sun.intensity = state.sunPower;
  scene.environmentIntensity = state.env;
  renderer.toneMappingExposure = state.exposure;
};

const applyScene = () => {
  const s = SCENES[state.scene];
  scene.background = state.transparent ? null : new THREE.Color(s.sky);
  (ground.material as THREE.MeshStandardMaterial).color.set(s.ground);
  ground.visible = !state.transparent;
};

// ---------------------------------------------------------------- camera presets
const VIEWS: Record<string, {pos: [number, number, number]; target: [number, number, number]}> = {
  front: {pos: [0, 0.85, 3.6], target: [0, 0.62, 0]},
  'three-quarter': {pos: [2.2, 1.3, 3.2], target: [0, 0.6, 0]},
  side: {pos: [3.6, 0.85, 0], target: [0, 0.62, 0]},
  back: {pos: [-1.6, 1.2, -3.3], target: [0, 0.6, 0]},
};
const view = (name: string) => {
  const v = VIEWS[name];
  camera.position.set(...v.pos);
  controls.target.set(...v.target);
  controls.update();
};
addEventListener('keydown', (e) => {
  const k = ['1', '2', '3', '4'].indexOf(e.key);
  if (k >= 0) view(Object.keys(VIEWS)[k]);
});

// ---------------------------------------------------------------- export
const download = (blob: Blob, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
const actions = {
  png: () => {
    renderer.render(scene, camera);
    renderer.domElement.toBlob((b) => b && download(b, `walkling_${Date.now()}.png`), 'image/png');
  },
  glb: () => {
    new GLTFExporter().parse(
      hero.group,
      (res) => download(new Blob([res as ArrayBuffer], {type: 'model/gltf-binary'}), 'walkling.glb'),
      (err) => console.error(err),
      {binary: true},
    );
  },
  resetShape: () => {
    Object.assign(state.shape, DEFAULT_SHAPE);
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    rebuild();
    rebuildLineup();
  },
  front: () => view('front'),
  threeQuarter: () => view('three-quarter'),
  side: () => view('side'),
  back: () => view('back'),
};

// ---------------------------------------------------------------- GUI
const gui = new GUI({title: 'Walkling'});
const all = () => {
  rebuild();
  rebuildLineup();
};

const fPose = gui.addFolder('姿势 Pose');
fPose.add(state, 'pose', Object.keys(POSES)).name('preset').onChange(() => rebuild());
fPose.add(state, 'animate').name('walk cycle');
fPose.add(state, 'speed', 0.2, 2, 0.05).name('cycle speed');
fPose.add(state, 'headYaw', -60, 60, 1).onChange(() => rebuild());
fPose.add(state, 'headPitch', -40, 40, 1).onChange(() => rebuild());
fPose.add(state, 'headRoll', -30, 30, 1).onChange(() => rebuild());
fPose.add(state, 'lean', -30, 30, 1).onChange(() => rebuild());

const fCol = gui.addFolder('配色 Colours');
fCol
  .add(state, 'palette', [...Object.keys(CAST), ...Object.keys(PALETTES)])
  .onChange((name: string) => {
    Object.assign(state, paletteOf(name));
    fCol.controllersRecursive().forEach((c) => c.updateDisplay());
    rebuild();
  });
fCol.addColor(state, 'head').onChange(() => rebuild());
fCol.addColor(state, 'thorax').name('thorax + arms').onChange(() => rebuild());
fCol.addColor(state, 'abdomen').name('abdomen + legs').onChange(() => rebuild());
fCol.add(state, 'roughness', 0.2, 1, 0.01).onChange(all);

const fShape = gui.addFolder('比例 Shape').close();
const S = state.shape;
const ranges: Partial<Record<keyof WalklingShape, [number, number, number]>> = {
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
for (const k of Object.keys(S) as Array<keyof WalklingShape>) {
  const r = ranges[k];
  if (r) fShape.add(S, k, ...r).onChange(all);
}
fShape.add(actions, 'resetShape').name('reset shape');

const fScene = gui.addFolder('场景 Scene');
fScene.add(state, 'scene', Object.keys(SCENES)).onChange(applyScene);
fScene.add(state, 'lineup').name('group of five').onChange(rebuildLineup);
fScene.add(state, 'sunAz', -180, 180, 1).onChange(applyLight);
fScene.add(state, 'sunAlt', 5, 89, 1).onChange(applyLight);
fScene.add(state, 'sunPower', 0, 6, 0.05).onChange(applyLight);
fScene.add(state, 'env', 0, 2, 0.01).name('ambient (env)').onChange(applyLight);
fScene.add(state, 'exposure', 0.4, 2, 0.01).onChange(applyLight);
fScene.add(state, 'transparent').name('transparent bg').onChange(applyScene);

const fCam = gui.addFolder('机位 Camera');
fCam.add(actions, 'front').name('1 front');
fCam.add(actions, 'threeQuarter').name('2 three-quarter');
fCam.add(actions, 'side').name('3 side');
fCam.add(actions, 'back').name('4 back');

const fOut = gui.addFolder('导出 Export');
fOut.add(actions, 'png').name('save PNG');
fOut.add(actions, 'glb').name('save GLB (hero)');

// ---------------------------------------------------------------- loop
applyLight();
applyScene();
rebuild();
rebuildLineup();

const clock = new THREE.Clock();
let phase = 0;
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (state.animate && state.pose === 'walk') {
    phase = (phase + dt * 1.6 * state.speed) % 1;
    rebuild(phase);
  }
  controls.update();
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// debug handle for scripted checks
Object.assign(window as unknown as Record<string, unknown>, {__wk: {THREE, scene, camera, controls, hero, state, rebuild, rebuildLineup, view, applyLight, applyScene, gui}});
