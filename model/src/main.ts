import * as THREE from 'three';
import {TrackballControls} from 'three/examples/jsm/controls/TrackballControls.js';
import {TransformControls} from 'three/examples/jsm/controls/TransformControls.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import GUI from 'lil-gui';
import {CAST, DEFAULT_SHAPE, PALETTES, paletteOf, Walkling, type WalklingShape} from './walkling';
import {holdOf, poseOf, POSE_LABELS, setFigurePose, setFigureHold, type Figure} from './scene';
import {PROP_LABELS, WEAR_LABELS} from './props';
import {clone, formationFile, listFormations, loadFormation, saveFormation, parseFormation, SHAPE_RANGES, MAX_FIGURES, type Formation} from './formation';
import {type Angles, zeroAngles, rotation, figureRotation, setFigureRotation, wrap360, signedAngle} from './rotation';

// Renderer and viewer camera: model coordinates do not depend on orbit camera.
const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true, alpha: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();
scene.environmentIntensity = 0.55;
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 300);
camera.position.set(2.2, 1.3, 3.2);
// Register the gizmo first, so a gizmo press disables the trackball before it can capture the pointer.
const transform = new TransformControls(camera, renderer.domElement);
transform.setMode('translate');
transform.setSpace('world');
transform.setSize(0.8);
const helper = transform.getHelper();
scene.add(helper);
const controls = new TrackballControls(camera, renderer.domElement);
controls.target.set(0, 0.6, 0);
controls.staticMoving = true;
controls.rotateSpeed = 1.15;
controls.minDistance = 0.15;
controls.update();
transform.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value; });
const sun = new THREE.DirectionalLight('#fff4e0', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 4;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.01;
Object.assign(sun.shadow.camera, {left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 40});
sun.shadow.camera.updateProjectionMatrix();
scene.add(sun, sun.target, new THREE.HemisphereLight('#bcd6ff', '#7a6a4a', 0.7));
const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({color: '#b9c24a', roughness: 0.9}));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const cast = new THREE.Group();
cast.name = 'Formation';
scene.add(cast);

const SCENES: Record<string, {sky: string; ground: string}> = {
  'bridge (yellow-green)': {sky: '#86b6e8', ground: '#a9b23e'},
  studio: {sky: '#d9d6d0', ground: '#cfcbc3'},
  sand: {sky: '#8fbbe6', ground: '#d8c3a0'},
  rock: {sky: '#8fbbe6', ground: '#9a8670'},
};
const state = {
  scene: 'bridge (yellow-green)', sunAz: 35, sunAlt: 50, sunPower: 2.6, env: 0.55,
  exposure: 1.0, transparent: false, gizmo: true, name: 'formation_' + Date.now(),
};
const paletteNames = [...Object.keys(CAST), ...Object.keys(PALETTES)];
const defaultColors = (palette: string) => ({...paletteOf(palette), eye: '#f6f4ee', pupil: '#0c0c0c'});
type Actor = {f: Figure; w: Walkling; animate: boolean; speed: number};
const actors: Actor[] = [];
let selected = -1;
const statusEl = document.createElement('div');
statusEl.id = 'model-status';
document.body.appendChild(statusEl);
const status = (message: string) => { statusEl.textContent = message; };
const current = () => actors[selected];
const applyTransform = (a: Actor) => {
  const f = a.f;
  a.w.group.position.set(f.at[0], f.y, f.at[1]);
  a.w.group.quaternion.copy(figureRotation(f));
  a.w.group.scale.setScalar(f.scale ?? 1);
};
const params = (f: Figure) => ({
  shape: {...DEFAULT_SHAPE, ...f.shape}, pose: poseOf(f), colors: f.colors ?? defaultColors(f.palette),
  roughness: f.roughness ?? 0.62, hold: holdOf(f), wear: f.wear, flat: false,
});
const rebuild = (a = current()) => { if (a) { a.w.set(params(a.f)); applyTransform(a); } };
const nextPalette = () => Object.keys(CAST).find(p => !actors.some(a => a.f.palette === p)) ?? Object.keys(CAST)[actors.length % Object.keys(CAST).length];
const makeActor = (f: Figure): Actor => {
  f = clone(f);
  f.shape = {...DEFAULT_SHAPE, ...f.shape};
  f.colors ??= defaultColors(f.palette);
  f.scale ??= 1; f.roughness ??= 0.62; f.phase ??= 0;
  f.head = [f.head?.[0] ?? 0, f.head?.[1] ?? 0, f.head?.[2] ?? 0];
  f.lean ??= 0; f.mirror ??= false; f.wear ??= [];
  const a = {f, w: new Walkling(params(f)), animate: false, speed: 1};
  cast.add(a.w.group);
  applyTransform(a);
  return a;
};
const attach = () => {
  transform.detach();
  if (state.gizmo && current()) transform.attach(current().w.group);
};
const select = (i: number) => {
  selected = i >= 0 && i < actors.length ? i : -1;
  attach();
  buildActorGui();
};
const addActor = (init?: Figure) => {
  if (actors.length >= MAX_FIGURES) { status('最多支持 ' + MAX_FIGURES + ' 个角色'); return; }
  const x = actors.length ? Math.max(...actors.map(a => a.f.at[0])) + 1.4 : 0;
  if (x > 100 && !init) { status('请先将角色移回建模范围'); return; }
  const f = init ?? {palette: nextPalette(), pose: 'stand', at: [x, 0], y: 0, face: 0};
  actors.push(makeActor(f));
  select(actors.length - 1);
  status('已添加角色 ' + actors.length);
};
const duplicate = () => {
  const a = current();
  if (!a) return;
  const f = clone(a.f);
  f.at[0] = Math.min(100, f.at[0] + 1.2);
  addActor(f);
};
const remove = () => {
  if (!current()) return;
  transform.detach();
  const [a] = actors.splice(selected, 1);
  cast.remove(a.w.group); a.w.dispose();
  select(Math.min(selected, actors.length - 1));
};
const addCast = () => {
  const missing = Object.keys(CAST).filter(p => !actors.some(a => a.f.palette === p));
  if (actors.length + missing.length > MAX_FIGURES) { status('角色数量超出限制'); return; }
  for (const p of missing) {
    const x = actors.length ? Math.max(...actors.map(a => a.f.at[0])) + 1.4 : 0;
    if (x > 100) { status('请先将角色移回建模范围'); return; }
    actors.push(makeActor({palette: p, pose: 'stand', at: [x, 0], y: 0, face: 0}));
  }
  select(actors.length - 1);
  fitAll();
};
transform.addEventListener('objectChange', () => {
  const a = current(); if (!a) return;
  const p = a.w.group.position;
  p.clampScalar(-100, 100);
  a.f.at = [p.x, p.z]; a.f.y = p.y;
  if (transform.mode === 'rotate') {
    setFigureRotation(a.f,a.w.group.quaternion);
    transformState.yaw = a.f.face;
    transformState.pitch = wrap360(a.f.bodyPitch??0);
    transformState.roll = wrap360(a.f.bodyRoll??0);
  }
  // Geometry, pose, facing and scale are untouched during translation.
  transformState.x = p.x; transformState.y = p.y; transformState.z = p.z;
  transformFolder?.controllersRecursive().forEach(c => c.updateDisplay());
});
let clickStart: {x: number; y: number; gizmo: boolean} | null = null;
renderer.domElement.addEventListener('pointerdown', e => {
  if (e.button === 0) clickStart = {x: e.clientX, y: e.clientY, gizmo: transform.dragging || !!transform.axis};
});
renderer.domElement.addEventListener('pointerup', e => {
  const start = clickStart; clickStart = null;
  if (e.button !== 0 || !start || start.gizmo || transform.dragging || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1, 1-(e.clientY-r.top)/r.height*2), camera);
  const hit = ray.intersectObjects(actors.map(a => a.w.group), true)[0];
  if (hit) {
    let o: THREE.Object3D | null = hit.object;
    while (o && o.parent !== cast) o = o.parent;
    const i = actors.findIndex(a => a.w.group === o);
    if (i >= 0) select(i);
  }
});
renderer.domElement.addEventListener('pointercancel', () => { clickStart = null; });

const applyLight = () => {
  const az = THREE.MathUtils.degToRad(state.sunAz), alt = THREE.MathUtils.degToRad(state.sunAlt);
  sun.position.set(Math.sin(az)*Math.cos(alt), Math.sin(alt), Math.cos(az)*Math.cos(alt)).multiplyScalar(8);
  sun.intensity = state.sunPower; scene.environmentIntensity = state.env;
  renderer.toneMappingExposure = state.exposure;
};
const applyScene = () => {
  const s = SCENES[state.scene];
  scene.background = state.transparent ? null : new THREE.Color(s.sky);
  (ground.material as THREE.MeshStandardMaterial).color.set(s.ground);
  ground.visible = !state.transparent;
};
const cameraAngles = zeroAngles();
function readCameraAngles() {
  const e=new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ');
  Object.assign(cameraAngles,{yaw:wrap360(THREE.MathUtils.radToDeg(e.y)),pitch:wrap360(THREE.MathUtils.radToDeg(e.x)),roll:wrap360(THREE.MathUtils.radToDeg(e.z))});
}
function setCameraAngles(a: Angles) {
  const q=rotation(a), d=Math.max(.15,camera.position.distanceTo(controls.target));
  camera.position.copy(controls.target).add(new THREE.Vector3(0,0,d).applyQuaternion(q));
  camera.up.set(0,1,0).applyQuaternion(q);
  camera.lookAt(controls.target);
  controls.update();
  Object.assign(cameraAngles,a);
}
controls.addEventListener('end',readCameraAngles);
const VIEWS: Record<string, [number, number, number]> = {
  front: [0, 0.23, 1], 'three-quarter': [2.2, 0.7, 3.2], side: [1, 0.23, 0], back: [0, 0.23, -1],
};
function fitAll(direction?: THREE.Vector3) {
  const bounds = new THREE.Box3().setFromObject(cast);
  if (bounds.isEmpty()) return;
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const dir = direction ?? camera.position.clone().sub(controls.target).normalize();
  const angle = THREE.MathUtils.degToRad(camera.fov / 2);
  const limitingAngle = Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect));
  const distance = Math.max(3, sphere.radius / Math.sin(limitingAngle) * 1.15);
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(dir.normalize(), distance);
  camera.far = Math.max(300, distance * 4);
  camera.updateProjectionMatrix(); controls.update(); readCameraAngles();
}
const view = (name: string) => { const v = VIEWS[name]; if (v) {camera.up.set(0,1,0);fitAll(new THREE.Vector3(...v));} };
const download = (blob: Blob, name: string) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
const snapshot = (onlySelected = false): Formation => parseFormation({version: 1, name: state.name.trim(), figures: onlySelected ? (current() ? [current().f] : []) : actors.map(a => a.f)});
const openFormation = (f: Formation) => {
  const parsed = parseFormation(f);
  // Build first, so a failed import never discards the current model.
  const fresh: Actor[] = [];
  try { for (const figure of parsed.figures) fresh.push(makeActor(figure)); }
  catch (e) { fresh.forEach(a => {cast.remove(a.w.group); a.w.dispose();}); throw e; }
  transform.detach();
  actors.forEach(a => {cast.remove(a.w.group); a.w.dispose();});
  actors.splice(0, actors.length, ...fresh);
  state.name = parsed.name;
  select(0); fitAll(); gui.controllersRecursive().forEach(c => c.updateDisplay());
  status('已打开建模：' + parsed.name);
};
const report = (e: unknown) => status('操作失败：' + String(e));
const actions = {
  png: () => {
    const was = helper.visible; helper.visible = false;
    renderer.render(scene, camera);
    renderer.domElement.toBlob(b => b && download(b, 'walkling_' + Date.now() + '.png'), 'image/png');
    helper.visible = was;
  },
  glb: () => new GLTFExporter().parse(cast, res => download(new Blob([res as ArrayBuffer], {type: 'model/gltf-binary'}), 'formation.glb'), report, {binary: true}),
  save: async () => { try { const f = snapshot(); const path = await saveFormation(f); status('已保存：' + path); } catch (e) { report(e); } },
  saveSelected: async () => { try { const f = snapshot(true); const path = await saveFormation(f); status('已保存单人建模：' + path); } catch (e) { report(e); } },
  json: () => {try {const f = snapshot(); download(new Blob([JSON.stringify(f,null,2)], {type:'application/json'}), f.name+'.json');} catch(e){report(e);}},
  openFile: () => formationFile(openFormation, report),
  openLibrary: async () => {
    try {
      const names = await listFormations();
      if (!names.length) {status('建模库为空'); return;}
      const n = prompt('输入建模名称（打开会替换当前建模）：\n' + names.join('\n'), names[names.length-1]);
      if (n !== null) {if(!names.includes(n)) throw Error('找不到建模'); openFormation(await loadFormation(n));}
    } catch(e){report(e);}
  },
};

const gui = new GUI({title: 'Walkling 多角色建模'});
const fActors = gui.addFolder('角色管理');
fActors.add({add: () => {addActor(); fitAll();}}, 'add').name('添加角色');
fActors.add({addCast}, 'addCast').name('添加剩余五人角色');
fActors.add({duplicate}, 'duplicate').name('复制选中角色');
fActors.add({remove}, 'remove').name('删除选中角色');
fActors.add(state, 'gizmo').name('显示三轴操作工具').onChange(attach);
const gizmoMode = {mode:'translate'};
fActors.add(gizmoMode,'mode',{'移动三轴':'translate','旋转三轴':'rotate'}).name('三轴工具模式').onChange((v:'translate'|'rotate')=>transform.setMode(v));
let actorFolder = gui.addFolder('选中角色');
let transformFolder: GUI | null = null;
const transformState = {x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1};
function buildActorGui() {
  actorFolder.destroy();
  actorFolder = gui.addFolder('选中角色');
  fActors.domElement.after(actorFolder.domElement);
  const menu = {selected};
  const choices: Record<string, number> = {'未选择': -1};
  actors.forEach((a,i) => { choices[(i+1) + ' · ' + a.f.palette] = i; });
  actorFolder.add(menu, 'selected', choices).name('切换角色').onChange((i: number) => select(Number(i)));
  transformFolder = null;
  const a = current(); if(!a) return;
  const f = a.f;
  transformFolder = actorFolder.addFolder('三维位置 / 比例');
  Object.assign(transformState,{x:f.at[0], y:f.y, z:f.at[1], yaw:f.face, pitch:wrap360(f.bodyPitch??0), roll:wrap360(f.bodyRoll??0), scale:f.scale ?? 1});
  const updateTransform = () => {
    f.at = [transformState.x, transformState.z]; f.y = transformState.y; f.face = transformState.yaw; f.bodyPitch=signedAngle(transformState.pitch); f.bodyRoll=signedAngle(transformState.roll); f.scale = transformState.scale;
    applyTransform(a);
  };
  for (const k of ['x','y','z'] as const) transformFolder.add(transformState,k,-100,100,0.01).name(k.toUpperCase()+' 坐标').onChange(updateTransform);
  transformFolder.add(transformState,'yaw',-180,180,1).name('朝向 Y 轴').onChange(updateTransform);
  transformFolder.add(transformState,'pitch',0,360,1).name('俯仰 X 轴 (360°)').onChange(updateTransform);
  transformFolder.add(transformState,'roll',0,360,1).name('侧倾 Z 轴 (360°)').onChange(updateTransform);
  transformFolder.add(transformState,'scale',0.3,3,0.01).name('等比例缩放').onChange(updateTransform);
  transformFolder.add({reset:()=>{Object.assign(transformState,{x:0,y:0,z:0,yaw:0,pitch:0,roll:0,scale:1});updateTransform();transformFolder?.controllersRecursive().forEach(c=>c.updateDisplay());}},'reset').name('重置位置及缩放');
  const p = actorFolder.addFolder('动作');
  p.add(f,'pose',Object.fromEntries(Object.entries(POSE_LABELS).map(([k,v])=>[v,k]))).name('姿势（互斥）').onChange((v:string)=>{setFigurePose(f,v);rebuild(a);buildActorGui();});
  if (f.pose === 'walk') {
    p.add(a,'animate').name('播放走路循环'); p.add(a,'speed',0.2,2,0.05).name('速度');
    p.add(f,'phase',0,1,0.01).name('走路相位').listen().onChange(()=>rebuild(a));
  }
  p.add(f,'mirror').name('左右镜像').onChange(()=>rebuild(a));
  const head={yaw:f.head![0],pitch:f.head![1],roll:f.head![2]??0};
  const setHead=()=>{f.head=[head.yaw,head.pitch,head.roll];rebuild(a);};
  p.add(head,'yaw',-90,90,1).name('转头').onChange(setHead);
  p.add(head,'pitch',-45,45,1).name('低头 / 抬头').onChange(setHead);
  p.add(head,'roll',-45,45,1).name('头部侧倾').onChange(setHead);
  p.add(f,'lean',-30,40,1).name('前倾').onChange(()=>rebuild(a));
  const col=actorFolder.addFolder('配色');
  col.add(f,'palette',paletteNames).name('角色身份').onChange((v:string)=>{f.colors=defaultColors(v);rebuild(a);buildActorGui();});
  for(const k of ['head','thorax','abdomen'] as const) col.addColor(f.colors!,k).onChange(()=>rebuild(a));
  col.add(f,'roughness',0.2,1,0.01).name('粗糙度').onChange(()=>rebuild(a));
  const sh=actorFolder.addFolder('比例 Shape').close();
  for(const k of Object.keys(DEFAULT_SHAPE) as (keyof WalklingShape)[]) {
    const r=SHAPE_RANGES[k]; if(r) sh.add(f.shape!,k,...r).onChange(()=>rebuild(a));
  }
  sh.add({reset:()=>{Object.assign(f.shape!,DEFAULT_SHAPE);rebuild(a);sh.controllersRecursive().forEach(c=>c.updateDisplay());}},'reset').name('恢复默认比例');
  const prop=actorFolder.addFolder('道具及穿戴').close();
  prop.add({v:holdOf(f)??''},'v',{无:'',...Object.fromEntries(Object.entries(PROP_LABELS).map(([k,v])=>[v,k]))}).name('双手持物').onChange((v:string)=>{setFigureHold(f,v);rebuild(a);buildActorGui();});
  for(const [k,label] of Object.entries(WEAR_LABELS)) prop.add({v:!!f.wear?.includes(k)},'v').name(label).onChange((v:boolean)=>{
    const set=new Set(f.wear);if(v)set.add(k);else set.delete(k);f.wear=[...set];rebuild(a);
  });
}
const fScene=gui.addFolder('场景与灯光').close();
fScene.add(state,'scene',Object.keys(SCENES)).onChange(applyScene);
fScene.add(state,'sunAz',-180,180,1).onChange(applyLight);
fScene.add(state,'sunAlt',5,89,1).onChange(applyLight);
fScene.add(state,'sunPower',0,6,0.05).onChange(applyLight);
fScene.add(state,'env',0,2,0.01).onChange(applyLight);
fScene.add(state,'exposure',0.4,2,0.01).onChange(applyLight);
fScene.add(state,'transparent').name('透明背景').onChange(applyScene);
const fCam=gui.addFolder('机位 / 360° 自由视角').close();
for(const [k,label] of [['yaw','观察方位 Y (°)'],['pitch','观察俯仰 X (°)'],['roll','观察侧倾 Z (°)']] as const)
  fCam.add(cameraAngles,k,0,360,1).name(label).onChange(()=>setCameraAngles({...cameraAngles})).listen();
fCam.add({reset:()=>setCameraAngles(zeroAngles())},'reset').name('正面 / 视角归零');
for(const n of Object.keys(VIEWS)) fCam.add({view:()=>view(n)},'view').name(n);
fCam.add({fit:()=>fitAll()},'fit').name('适配所有角色');
const fOut=gui.addFolder('建模保存 / 导入');
fOut.add(state,'name').name('建模名称');
fOut.add(actions,'save').name('保存整组到建模库');
fOut.add(actions,'saveSelected').name('仅保存选中角色');
fOut.add(actions,'openLibrary').name('打开建模库中的建模');
fOut.add(actions,'json').name('下载可编辑 JSON');
fOut.add(actions,'openFile').name('打开 JSON 文件');
fOut.add(actions,'png').name('导出 PNG');
fOut.add(actions,'glb').name('导出整组 GLB');
addEventListener('keydown',e=>{
  const t=e.target as HTMLElement;
  if(t?.matches('input,select,textarea,[contenteditable]'))return;
  const k=['1','2','3','4'].indexOf(e.key);
  if(k>=0)view(Object.keys(VIEWS)[k]);
  else if(e.key==='Delete')remove();
  else if(e.key==='Escape')select(-1);
});
applyLight();applyScene();addActor();view('three-quarter');
const clock=new THREE.Clock();
renderer.setAnimationLoop(()=>{
  const dt=Math.min(clock.getDelta(),0.1);
  for(const a of actors) if(a.animate && a.f.pose==='walk'){
    a.f.phase=((a.f.phase??0)+dt*1.6*a.speed)%1;rebuild(a);
  }
  if(controls.enabled) controls.update();renderer.render(scene,camera);
});
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);controls.handleResize();});
Object.assign(window,{__wk:{THREE,scene,camera,controls,transform,cast,actors,state,select,addActor,duplicate,remove,rebuild,view,fitAll,snapshot,openFormation,actions,gui,cameraAngles,setCameraAngles,get selected(){return selected;},get hero(){return current()?.w;}}});
