// The backdrop: the voxel run's ship flying through gates. Code and models are the game's own, loaded from its live site.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';

const GAME = 'https://nachotassino.github.io/clauding/moodboard/';
const script = src => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), {src: GAME + src, onload: ok, onerror: () => no(new Error('missing ' + src))})));
const [V] = await Promise.all([import(GAME + 'voxel.js'), script('forma-v3/set.js'), script('models/craft.js')]);
const {PINK, VIOLET} = window.NS, ACID = '#c0fc04', COLOURS = [ACID, PINK, VIOLET, '#ff5500'];

const canvas = document.querySelector('canvas');
const gl = new THREE.WebGLRenderer({canvas, antialias: true});
gl.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1, .1, 400);
scene.background = new THREE.Color('#07060d');
scene.fog = new THREE.Fog('#07060d', 30, 150);
const env = window.NS.studio(THREE, window.NS.SET.craft, window.NS.SET.craft.dir, 512, 256);
env.image.data = Uint16Array.from(env.image.data, THREE.DataUtils.toHalfFloat); env.type = THREE.HalfFloatType;
scene.environment = env;
const light = (color, k, ...at) => { const l = new THREE.DirectionalLight(color, k); l.position.set(...at); scene.add(l); return l; };
light(PINK, 1.6, -1, .3, .2); const rim = light(VIOLET, 2.5, 1, -.2, -.4); light('#ffffff', 1, .2, 1, .6);
const composer = new EffectComposer(gl);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), .7, .45, 1));
composer.addPass(new OutputPass());

// ---- the ship, voxelized from the moodboard model ----
const glb = await new GLTFLoader().parseAsync(Uint8Array.from(atob(window.M.craft), c => c.charCodeAt(0)).buffer, '');
glb.scene.rotation.x = window.NS.SET.craft.turn || 0; glb.scene.updateMatrixWorld(true);
const palette = [null], ids = new Map(), tris = [], v = new THREE.Vector3(), turn = new THREE.Matrix3();
glb.scene.traverse(o => {
  if (!o.isMesh) return;
  const m = o.material, glows = m.emissive.getHex() !== 0, c = glows ? m.emissive.clone().multiplyScalar(2.2) : m.color, metal = !glows && m.metalness >= .8;
  const key = `${c.r},${c.g},${c.b},${metal}`;
  if (!ids.has(key)) ids.set(key, palette.push({color: [c.r, c.g, c.b], glow: glows, metal}) - 1);
  const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal, index = o.geometry.index;
  turn.getNormalMatrix(o.matrixWorld);
  for (let i = 0; i < (index || pos).count; i += 3) {
    const p = [], n = [];
    for (let k = 0; k < 3; k++) {
      const at = index ? index.getX(i + k) : i + k;
      p.push(...v.fromBufferAttribute(pos, at).applyMatrix4(o.matrixWorld).toArray());
      n.push(...v.fromBufferAttribute(nor, at).applyMatrix3(turn).normalize().toArray());
    }
    tris.push({p, n, id: ids.get(key)});
  }
});
const box = new THREE.Box3().setFromObject(glb.scene), size = box.getSize(v), voxel = Math.max(size.x, size.y, size.z) / 220;
const g = V.voxelize(tris, voxel, palette);
const centre = new THREE.Vector3(g.nx, g.ny, g.nz).multiplyScalar(voxel / 2).add(box.min);
const meshes = V.mesh(g, palette, voxel);
const ship = new THREE.Group();
for (const [name, material] of [
  ['lit', new THREE.MeshStandardMaterial({vertexColors: true, metalness: .55, roughness: .34, envMapIntensity: 1.5})],
  ['metal', new THREE.MeshStandardMaterial({vertexColors: true, metalness: 1, roughness: .14, envMapIntensity: 1.7})],
  ['glow', new THREE.MeshBasicMaterial({vertexColors: true})]]) {
  const b = meshes[name], geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) geo.setAttribute(k, new THREE.Float32BufferAttribute(b[k], 3));
  geo.setIndex(b.index);
  ship.add(new THREE.Mesh(geo, material));
}
scene.add(ship);

// thrusters: additive cones, bright at the nozzle
const flameMat = new THREE.MeshBasicMaterial({transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true});
const flames = [[0, 0, -1.6, .14], [.98, -.02, -1.76, .1], [-.98, -.02, -1.76, .1]].map(([x, y, z, r]) => {
  const geo = new THREE.ConeGeometry(r, 1, 20, 6, true).rotateX(-Math.PI / 2).translate(0, 0, -.5);
  const c = new THREE.Color(PINK).multiplyScalar(2.4), at = geo.attributes.position, colours = [];
  for (let i = 0; i < at.count; i++) { const k = Math.max(0, 1 + at.getZ(i)) ** 1.6; colours.push(c.r * k, c.g * k, c.b * k); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  const flame = new THREE.Mesh(geo, flameMat);
  flame.position.set(x, y, z).sub(centre);
  ship.add(flame);
  return flame;
});

// ---- what streams past: square gates, loose voxels, speed streaks ----
const cube = new THREE.BoxGeometry(1, 1, 1), dummy = new THREE.Object3D(), tint = new THREE.Color();
const FAR = 160, NEAR = -14;
function stream(count, glow, place) {
  const mesh = new THREE.InstancedMesh(cube, new THREE.MeshBasicMaterial(), count);
  const items = Array.from({length: count}, (_, i) => place(i));
  items.forEach((it, i) => mesh.setColorAt(i, tint.set(it.colour).multiplyScalar(glow)));
  mesh.frustumCulled = false;
  scene.add(mesh);
  return dz => {
    items.forEach((it, i) => {
      it.z -= dz * (it.speed || 1);
      if (it.z < NEAR) it.z += FAR - NEAR;
      dummy.position.set(it.x, it.y, it.z); dummy.scale.set(it.w, it.h, it.d); dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}
const rand = (a, b) => a + Math.random() * (b - a), pick = i => COLOURS[i % COLOURS.length];
const around = (from, to) => { const a = rand(0, Math.PI * 2), r = rand(from, to); return {x: Math.cos(a) * r, y: Math.sin(a) * r}; };
const GATES = 8, SIDE = 9, BLOCKS = 4 * SIDE;
const move = [
  stream(GATES * BLOCKS, 1.3, i => {
    const gate = Math.floor(i / BLOCKS), j = i % BLOCKS, s = (j % SIDE) / SIDE * 16 - 8, side = Math.floor(j / SIDE);
    const [x, y] = [[s, 8], [8, -s], [-s, -8], [-8, s]][side];
    return {x, y, z: NEAR + gate * (FAR - NEAR) / GATES, w: .5, h: .5, d: .5, colour: pick(gate)};
  }),
  stream(420, .5, i => { const s = rand(.15, .9); return {...around(10, 45), z: rand(NEAR, FAR), w: s, h: s, d: s, colour: pick(i)}; }),
  stream(220, 2.2, i => ({...around(7, 24), z: rand(NEAR, FAR), w: .025, h: .025, d: rand(1, 5), speed: rand(1.6, 3), colour: i % 5 ? '#e8e6de' : pick(i)})),
];

// ---- hovering a tile lights the ship in its colour and hits the boost ----
let boost = 0, target = 0;
const accent = new THREE.Color(VIOLET);
for (const a of document.querySelectorAll('nav a')) {
  const on = () => { target = 1; accent.set(a.dataset.accent); }, off = () => { target = 0; accent.set(VIOLET); };
  a.addEventListener('pointerenter', on); a.addEventListener('focus', on);
  a.addEventListener('pointerleave', off); a.addEventListener('blur', off);
}
const mouse = new THREE.Vector2();
addEventListener('pointermove', e => mouse.set(e.clientX / innerWidth - .5, e.clientY / innerHeight - .5));

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  gl.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  gl.setSize(w, h, false); composer.setPixelRatio(gl.getPixelRatio()); composer.setSize(w, h);
  camera.aspect = w / h;
  // portrait screens need a wider view to keep the whole ship in
  camera.fov = w < h ? 80 : 55;
  // the ship sits above the tiles, and right of the title on wide screens
  camera.setViewOffset(w, h, w > h ? -w * .08 : w * .14, h * (w > h ? .11 : .18), w, h);
}
addEventListener('resize', () => { resize(); if (still) draw(0, 0); });

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function draw(t, dt) {
  boost += (target - boost) * Math.min(1, dt * 5);
  rim.color.lerp(accent, Math.min(1, dt * 6));
  ship.position.set(Math.sin(t * .7) * .25 - mouse.x * 1.4, Math.sin(t * 1.3) * .12 - mouse.y * .7, 0);
  ship.rotation.set(mouse.y * .25, -mouse.x * .3, Math.sin(t * .55) * .22 + mouse.x * .7);
  camera.position.set(3.5 - mouse.x * 1.2, 2 - mouse.y, -5 - boost * .8);
  camera.lookAt(0, 0, .6);
  flames.forEach(f => f.scale.z = (.9 + boost * 1.6) * rand(.85, 1.15));
  move.forEach(step => step(dt * (26 + boost * 70)));
  composer.render();
}
resize();
draw(0, 0);
canvas.classList.add('on');
let last = performance.now();
if (!still) gl.setAnimationLoop(now => { const dt = Math.min(.05, (now - last) / 1000); last = now; draw(now / 1000, dt); });
