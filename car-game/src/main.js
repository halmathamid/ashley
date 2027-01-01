import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Sky } from "three/addons/objects/Sky.js";

const canvas = document.getElementById("view");
const loaderEl = document.getElementById("loader");
const loaderText = document.getElementById("loader-text");
const menuEl = document.getElementById("menu");
const hudEl = document.getElementById("hud");
const speedEl = document.getElementById("speed");
const distanceEl = document.getElementById("distance");
const incidentEl = document.getElementById("incident");

const ROAD_HALF = 4.3;
const LANE = 1.7;
const SHOULDER = 3.35;
const MAX_SPEED = 42;
const CAR_LENGTH = 4.7;
const CAR_WIDTH = 1.95;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xd7a06a, 0.0026);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1400);
const clock = new THREE.Clock();

const keys = new Set();
const hold = { left: false, right: false, accel: false, brake: false, horn: false };

const state = {
  mode: "loading",
  yaw: 0,
  speed: 0,
  steer: 0,
  distance: 0,
  hornPulse: 0,
  incident: null,
  invuln: 0,
  menuTime: 0,
};

let road;
let player;
let driverTemplate;
let traffic = [];
let sun;
let audio;
let depthTarget;
let fogScene;
let fogCamera;
let fogQuad;

function hash(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, ux), THREE.MathUtils.lerp(c, d, ux), uz);
}

function fbm(x, z) {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 5; i++) {
    v += noise(x * freq, z * freq) * amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return v;
}

function makeRoadCurve() {
  const pts = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const radius = 168 + Math.sin(a * 3) * 36 + Math.cos(a * 2) * 22;
    const y = 6 + Math.sin(a * 2) * 3.2 + Math.cos(a * 3) * 1.6;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius * 0.86));
  }
  return new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.35);
}

function buildRoadSamples(curve) {
  const samples = [];
  const count = 640;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const p = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
    samples.push({ t, p, tangent, right });
  }
  return samples;
}

function nearestSample(x, z) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < road.samples.length; i++) {
    const p = road.samples[i].p;
    const dx = p.x - x;
    const dz = p.z - z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  const sample = road.samples[best];
  const lateral = (x - sample.p.x) * sample.right.x + (z - sample.p.z) * sample.right.z;
  return { sample, index: best, lateral, dist: Math.sqrt(bestD) };
}

function roadHeight(x, z) {
  const near = nearestSample(x, z);
  return near.sample.p.y;
}

function terrainHeight(x, z) {
  const near = nearestSample(x, z);
  const ridge = Math.pow(fbm(x * 0.0045, z * 0.0045), 1.35);
  const detail = fbm(x * 0.02, z * 0.02);
  const mountain = 8 + ridge * 78 + detail * 6;
  const edge = THREE.MathUtils.smoothstep(near.dist, 12, 34);
  return THREE.MathUtils.lerp(near.sample.p.y - 0.15, mountain, edge);
}

function asphaltTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");
  g.fillStyle = "#4e4e52";
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const n = 40 + Math.random() * 36;
    g.fillStyle = `rgba(${n},${n},${n + 2},${0.18 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  g.fillStyle = "#d9d3c4";
  g.fillRect(18, 0, 8, 512);
  g.fillRect(486, 0, 8, 512);
  g.fillStyle = "#e6c15a";
  for (let y = 0; y < 512; y += 64) g.fillRect(250, y, 10, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function groundTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = fbm(x * 0.08, y * 0.08);
      const moss = n > 0.55;
      g.fillStyle = moss ? `rgb(${46 + n * 30},${68 + n * 28},${32})` : `rgb(${78 + n * 24},${62 + n * 16},${40})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRoadMesh(samples) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const lefts = [];
  const rights = [];
  samples.forEach((s, i) => {
    const lift = 0.04;
    const left = s.p.clone().addScaledVector(s.right, -ROAD_HALF);
    const right = s.p.clone().addScaledVector(s.right, ROAD_HALF);
    left.y += lift;
    right.y += lift;
    lefts.push(left);
    rights.push(right);
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
    const v = i * 0.18;
    uvs.push(0, v, 1, v);
  });
  for (let i = 0; i < samples.length; i++) {
    const a = i * 2;
    const b = ((i + 1) % samples.length) * 2;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: asphaltTexture(),
    roughness: 0.86,
    metalness: 0.04,
    envMapIntensity: 0.35,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);

  const shoulderPos = [];
  const shoulderIdx = [];
  samples.forEach((s, i) => {
    const innerL = s.p.clone().addScaledVector(s.right, -ROAD_HALF);
    const outerL = s.p.clone().addScaledVector(s.right, -(ROAD_HALF + 1.6));
    const innerR = s.p.clone().addScaledVector(s.right, ROAD_HALF);
    const outerR = s.p.clone().addScaledVector(s.right, ROAD_HALF + 1.6);
    outerL.y -= 0.08;
    outerR.y -= 0.08;
    innerL.y += 0.02;
    innerR.y += 0.02;
    shoulderPos.push(outerL.x, outerL.y, outerL.z, innerL.x, innerL.y, innerL.z);
    shoulderPos.push(innerR.x, innerR.y, innerR.z, outerR.x, outerR.y, outerR.z);
  });
  for (let i = 0; i < samples.length; i++) {
    const base = i * 4;
    const next = ((i + 1) % samples.length) * 4;
    shoulderIdx.push(base, next, base + 1, base + 1, next, next + 1);
    shoulderIdx.push(base + 2, next + 2, base + 3, base + 3, next + 2, next + 3);
  }
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute("position", new THREE.Float32BufferAttribute(shoulderPos, 3));
  sgeo.setIndex(shoulderIdx);
  sgeo.computeVertexNormals();
  const shoulder = new THREE.Mesh(
    sgeo,
    new THREE.MeshStandardMaterial({ color: 0x6d6254, roughness: 0.95, metalness: 0 }),
  );
  shoulder.receiveShadow = true;
  scene.add(shoulder);
}

function buildTerrain() {
  const size = 980;
  const seg = 180;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map: groundTexture(),
      roughness: 0.94,
      metalness: 0.0,
      color: 0xffffff,
    }),
  );
  mesh.receiveShadow = true;
  scene.add(mesh);
}

function buildForest() {
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.8, 5);
  trunkGeo.translate(0, 0.9, 0);
  const crownGeo = new THREE.ConeGeometry(1.35, 4.4, 6);
  crownGeo.translate(0, 3.5, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3424, roughness: 0.92 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f6a40, roughness: 0.82 });
  const count = 1600;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
  trunks.castShadow = true;
  crowns.castShadow = true;
  trunks.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let placed = 0;
  let guard = 0;
  while (placed < count && guard < 20000) {
    guard++;
    const x = (Math.random() - 0.5) * 860;
    const z = (Math.random() - 0.5) * 860;
    const near = nearestSample(x, z);
    if (near.dist < 11) continue;
    const y = terrainHeight(x, z);
    if (y > 62) continue;
    const scale = 0.75 + Math.random() * 0.9;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    crowns.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed;
  scene.add(trunks, crowns);

  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rocks = new THREE.InstancedMesh(
    rockGeo,
    new THREE.MeshStandardMaterial({ color: 0x6d675f, roughness: 0.9, metalness: 0.05 }),
    220,
  );
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  let r = 0;
  guard = 0;
  while (r < 220 && guard < 4000) {
    guard++;
    const x = (Math.random() - 0.5) * 800;
    const z = (Math.random() - 0.5) * 800;
    if (nearestSample(x, z).dist < 9) continue;
    const s = 0.5 + Math.random() * 1.6;
    dummy.position.set(x, terrainHeight(x, z) + s * 0.25, z);
    dummy.rotation.set(Math.random(), Math.random(), Math.random());
    dummy.scale.set(s, s * 0.7, s);
    dummy.updateMatrix();
    rocks.setMatrixAt(r, dummy.matrix);
    r++;
  }
  rocks.count = r;
  scene.add(rocks);
}

function setupSky() {
  const sky = new Sky();
  sky.scale.setScalar(1200);
  scene.add(sky);
  const uniforms = sky.material.uniforms;
  uniforms.turbidity.value = 9.5;
  uniforms.rayleigh.value = 3.1;
  uniforms.mieCoefficient.value = 0.014;
  uniforms.mieDirectionalG.value = 0.82;
  const sunPos = new THREE.Vector3();
  const elevation = 8;
  const azimuth = 148;
  const phi = THREE.MathUtils.degToRad(90 - elevation);
  const theta = THREE.MathUtils.degToRad(azimuth);
  sunPos.setFromSphericalCoords(1, phi, theta);
  uniforms.sunPosition.value.copy(sunPos);

  sun = new THREE.DirectionalLight(0xffc089, 4.6);
  sun.position.copy(sunPos).multiplyScalar(180);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 420;
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  scene.add(new THREE.HemisphereLight(0xffe0b8, 0x5c6844, 1.35));
  const fill = new THREE.DirectionalLight(0xc5d4ea, 0.85);
  fill.position.set(40, 30, 60);
  scene.add(fill);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(100);
  envSky.material.uniforms.turbidity.value = 9.5;
  envSky.material.uniforms.rayleigh.value = 3.1;
  envSky.material.uniforms.mieCoefficient.value = 0.014;
  envSky.material.uniforms.mieDirectionalG.value = 0.82;
  envSky.material.uniforms.sunPosition.value.copy(sunPos);
  envScene.add(envSky);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  pmrem.dispose();
}

function paintMaterials(root, color) {
  const paint = new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0.72,
    roughness: 0.2,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.35,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x9eb0c0,
    metalness: 0.15,
    roughness: 0.06,
    transparent: true,
    opacity: 0.24,
    envMapIntensity: 1.8,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.42, metalness: 0.25 });
  const tire = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.78, metalness: 0.02 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xb7bcc2, roughness: 0.24, metalness: 0.92, envMapIntensity: 1.2 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xe7f2ff, emissive: 0xcfe6ff, emissiveIntensity: 2.2, roughness: 0.2 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x6a1010, emissive: 0xff2a1a, emissiveIntensity: 1.4, roughness: 0.3 });
  const cabin = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.8 });

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const name = obj.name || "";
    if (name === "Body" || name.startsWith("Door") || name.startsWith("Mirror")) obj.material = paint;
    else if (name.startsWith("Glass")) obj.material = glass;
    else if (name.includes("Tire") || name.includes("Wall")) obj.material = tire;
    else if (name.includes("Rim") || name.includes("Spoke")) obj.material = rim;
    else if (name.startsWith("Light")) obj.material = lamp;
    else if (name.startsWith("Tail")) obj.material = tail;
    else if (name === "Interior") obj.material = cabin;
    else obj.material = trim;
    if (name.startsWith("Door")) obj.visible = false;
  });
  root.userData.tail = tail;
  return root;
}

function findWheels(root) {
  return ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"].map((name) => root.getObjectByName(name)).filter(Boolean);
}

function placeOnRoad(object, t, lateral) {
  const p = road.curve.getPointAt(((t % 1) + 1) % 1);
  const tangent = road.curve.getTangentAt(((t % 1) + 1) % 1).normalize();
  const right = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
  object.position.copy(p).addScaledVector(right, lateral);
  object.position.y = p.y + 0.02;
  object.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
  return tangent;
}

async function loadModels() {
  const loader = new GLTFLoader();
  loaderText.textContent = "بارکردنی سەیارە…";
  const carGltf = await loader.loadAsync("/models/coupe.glb");
  const driverGltf = await loader.loadAsync("/models/driver.glb");
  driverTemplate = driverGltf.scene;
  driverTemplate.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  player = {
    root: paintMaterials(carGltf.scene, 0xcfc6b6),
    wheels: [],
    t: 0.02,
    lateral: LANE,
  };
  player.wheels = findWheels(player.root);
  scene.add(player.root);
  placeOnRoad(player.root, player.t, player.lateral);
  state.yaw = player.root.rotation.y;

  const colors = [0x8ea0b5, 0x6d2c2c, 0x2f4a3a, 0xd8d2c4, 0x3d4f6b, 0xb08968];
  for (let i = 0; i < 6; i++) {
    const root = paintMaterials(carGltf.scene.clone(true), colors[i]);
    scene.add(root);
    const car = {
      root,
      wheels: findWheels(root),
      t: 0.12 + i * 0.13,
      lane: i % 2 === 0 ? LANE : -LANE * 0.15,
      speed: 16 + (i % 3) * 2.5,
      yield: 0,
      dir: i === 4 ? -1 : 1,
    };
    if (car.dir < 0) car.lane = -LANE;
    traffic.push(car);
    placeOnRoad(root, car.t, car.lane);
  }
}

function ensureAudio() {
  if (audio) return;
  const ctx = new AudioContext();
  const engine = ctx.createOscillator();
  const engineGain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  engine.type = "sawtooth";
  filter.type = "lowpass";
  filter.frequency.value = 420;
  engineGain.gain.value = 0.0;
  engine.connect(filter);
  filter.connect(engineGain);
  engineGain.connect(ctx.destination);
  engine.start();
  audio = { ctx, engine, engineGain, filter };
}

function honk() {
  if (!audio) return;
  const now = audio.ctx.currentTime;
  [392, 494].forEach((freq, i) => {
    const osc = audio.ctx.createOscillator();
    const gain = audio.ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.05, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    osc.connect(gain);
    gain.connect(audio.ctx.destination);
    osc.start(now + i * 0.01);
    osc.stop(now + 0.42);
  });
}

function inputState() {
  return {
    left: keys.has("ArrowLeft") || keys.has("KeyA") || hold.left,
    right: keys.has("ArrowRight") || keys.has("KeyD") || hold.right,
    accel: keys.has("ArrowUp") || keys.has("KeyW") || hold.accel,
    brake: keys.has("ArrowDown") || keys.has("KeyS") || hold.brake,
    horn: keys.has("KeyH") || keys.has("Space") || hold.horn,
  };
}

function updatePlayer(dt) {
  const input = inputState();
  if (input.horn && state.hornPulse <= 0) {
    honk();
    state.hornPulse = 0.55;
  }
  state.hornPulse = Math.max(0, state.hornPulse - dt);

  if (input.accel) state.speed += 16 * dt;
  else if (input.brake) state.speed -= (state.speed > 0.4 ? 28 : 10) * dt;
  else state.speed -= Math.sign(state.speed) * 6 * dt;

  if (!input.accel && !input.brake && Math.abs(state.speed) < 0.35) state.speed = 0;
  if (input.brake && Math.abs(state.speed) < 0.6 && !input.accel) state.speed = 0;
  state.speed = THREE.MathUtils.clamp(state.speed, -8, MAX_SPEED);

  const steerTarget = (input.left ? 1 : 0) + (input.right ? -1 : 0);
  state.steer = THREE.MathUtils.damp(state.steer, steerTarget, 8, dt);
  const length = road.curve.getLength();
  player.t = (player.t + (state.speed * dt) / length + 1) % 1;
  state.distance += Math.max(0, state.speed) * dt;

  const speedFactor = THREE.MathUtils.clamp(Math.abs(state.speed) / 10, 0, 1);
  player.lateral -= state.steer * 8.5 * speedFactor * dt * Math.sign(state.speed || 1);
  const limit = ROAD_HALF - 1.05;
  player.lateral = THREE.MathUtils.clamp(player.lateral, -limit, limit);
  placeOnRoad(player.root, player.t, player.lateral);
  player.root.rotation.y -= state.steer * 0.16 * Math.sign(state.speed || 1);
  state.yaw = player.root.rotation.y;

  const spin = (state.speed * dt) / 0.36;
  player.wheels.forEach((wheel) => {
    wheel.rotateX(spin);
  });
  if (player.root.userData.tail) {
    player.root.userData.tail.emissiveIntensity = input.brake || state.speed < 0.2 ? 3.2 : 1.3;
  }
}

function updateTraffic(dt) {
  const honking = state.hornPulse > 0;
  traffic.forEach((car) => {
    const playerNear = nearestSample(player.root.position.x, player.root.position.z);
    const carNear = nearestSample(car.root.position.x, car.root.position.z);
    let ahead = car.t - playerNear.sample.t;
    if (ahead < -0.5) ahead += 1;
    if (ahead > 0.5) ahead -= 1;
    const sameWay = car.dir > 0;
    const closeAhead = sameWay && ahead > 0.002 && ahead < 0.07;
    const beside = Math.abs(carNear.lateral - playerNear.lateral) < 2.6;

    if (honking && closeAhead && beside && state.mode === "drive") car.yield = 1;
    if (car.yield > 0) {
      car.lane = THREE.MathUtils.damp(car.lane, SHOULDER, 2.2, dt);
      car.speed = THREE.MathUtils.damp(car.speed, 7, 1.6, dt);
      if (ahead < -0.01 || ahead > 0.08) car.yield = Math.max(0, car.yield - dt * 0.35);
    } else {
      const cruise = car.dir > 0 ? LANE : -LANE;
      car.lane = THREE.MathUtils.damp(car.lane, cruise, 1.4, dt);
      car.speed = THREE.MathUtils.damp(car.speed, car.dir > 0 ? 18 : 15, 1.2, dt);
    }

    const length = road.curve.getLength();
    car.t = (car.t + (car.speed * car.dir * dt) / length + 1) % 1;
    placeOnRoad(car.root, car.t, car.lane);
    if (car.dir < 0) car.root.rotation.y += Math.PI;
    const spin = (car.speed * dt) / 0.36;
    car.wheels.forEach((wheel) => wheel.rotateX(car.dir * spin));
  });
}

function boxesOverlap(a, b) {
  const dx = a.position.x - b.position.x;
  const dz = a.position.z - b.position.z;
  if (Math.hypot(dx, dz) > 4.7) return false;
  const nearA = nearestSample(a.position.x, a.position.z);
  const nearB = nearestSample(b.position.x, b.position.z);
  return Math.abs(nearA.lateral - nearB.lateral) < 1.7;
}

function spawnDriver(carRoot, side) {
  const driver = driverTemplate.clone(true);
  scene.add(driver);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(carRoot.quaternion);
  driver.position.copy(carRoot.position).addScaledVector(right, side * 1.5);
  driver.position.y = carRoot.position.y;
  driver.rotation.y = carRoot.rotation.y;
  driver.userData.phase = Math.random() * 2;
  return driver;
}

function openDoors(root, amount) {
  const left = root.getObjectByName("Door_L");
  const right = root.getObjectByName("Door_R");
  if (left) {
    left.visible = amount > 0.02;
    left.rotation.y = amount * 1.05;
  }
  if (right) {
    right.visible = amount > 0.02;
    right.rotation.y = -amount * 1.05;
  }
}

function beginIncident(car) {
  state.mode = "incident";
  state.speed = 0;
  car.speed = 0;
  const drivers = [spawnDriver(player.root, -1), spawnDriver(car.root, 1)];
  state.incident = { car, time: 0, drivers, resolved: false };
  incidentEl.classList.remove("hidden");
}

function updateIncident(dt) {
  const incident = state.incident;
  if (!incident) return;
  incident.time += dt;
  const open = THREE.MathUtils.clamp((incident.time - 0.2) / 0.7, 0, 1);
  openDoors(player.root, open);
  openDoors(incident.car.root, open);

  const mid = player.root.position.clone().lerp(incident.car.root.position, 0.5);
  incident.drivers.forEach((driver, i) => {
    const target = mid.clone().add(new THREE.Vector3(i === 0 ? -0.8 : 0.8, 0, i === 0 ? 0.4 : -0.4));
    const walking = incident.time > 1.0 && incident.time < 3.4;
    if (walking) {
      const dir = target.clone().sub(driver.position);
      dir.y = 0;
      if (dir.length() > 0.15) {
        dir.normalize();
        driver.position.addScaledVector(dir, 1.35 * dt);
        driver.rotation.y = Math.atan2(dir.x, dir.z);
      }
    } else if (incident.time >= 3.4) {
      const look = mid.clone().sub(driver.position);
      driver.rotation.y = Math.atan2(look.x, look.z);
      const head = driver.getObjectByName("Head");
      if (head) head.rotation.x = -0.35;
    }
    const swing = walking ? Math.sin(incident.time * 9 + driver.userData.phase) * 0.55 : 0;
    const legL = driver.getObjectByName("LegL");
    const legR = driver.getObjectByName("LegR");
    const armL = driver.getObjectByName("ArmL");
    const armR = driver.getObjectByName("ArmR");
    if (legL) legL.rotation.x = swing;
    if (legR) legR.rotation.x = -swing;
    if (armL) armL.rotation.x = -swing * 0.6;
    if (armR) armR.rotation.x = swing * 0.6;
    driver.position.y = player.root.position.y;
  });
}

function endIncident() {
  if (!state.incident) return;
  const car = state.incident.car;
  state.incident.drivers.forEach((driver) => scene.remove(driver));
  openDoors(player.root, 0);
  openDoors(car.root, 0);
  player.t = (player.t - 0.008 + 1) % 1;
  placeOnRoad(player.root, player.t, player.lateral);
  state.yaw = player.root.rotation.y;
  car.t = (car.t + 0.012) % 1;
  placeOnRoad(car.root, car.t, car.lane);
  state.incident = null;
  state.mode = "drive";
  state.invuln = 2.5;
  incidentEl.classList.add("hidden");
}

function updateCamera(dt) {
  if (state.mode === "menu" || state.mode === "loading") {
    state.menuTime += dt;
    const p = player.root.position;
    const yaw = state.yaw + Math.sin(state.menuTime * 0.15) * 0.25;
    const side = 4.6;
    camera.position.set(
      p.x - Math.sin(yaw) * 7.2 + Math.cos(yaw) * side,
      p.y + 1.85,
      p.z - Math.cos(yaw) * 7.2 - Math.sin(yaw) * side,
    );
    camera.lookAt(p.x + Math.sin(state.yaw) * 1.2, p.y + 0.55, p.z + Math.cos(state.yaw) * 1.2);
    return;
  }
  const back = state.mode === "incident" ? 8.2 : 7.4;
  const height = state.mode === "incident" ? 3.1 : 2.6;
  const focus = state.incident
    ? player.root.position.clone().lerp(state.incident.car.root.position, 0.5)
    : player.root.position;
  const yaw = state.mode === "incident" ? state.yaw + 0.7 : state.yaw;
  const desired = new THREE.Vector3(
    focus.x - Math.sin(yaw) * back,
    focus.y + height,
    focus.z - Math.cos(yaw) * back,
  );
  camera.position.lerp(desired, 1 - Math.exp(-3.2 * dt));
  camera.lookAt(focus.x, focus.y + 0.8, focus.z);
}

function updateSunFollow() {
  const p = player.root.position;
  sun.target.position.copy(p);
  sun.position.set(p.x - 90, p.y + 28, p.z - 70);
}

function setupFogPass() {
  depthTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
    depthTexture: new THREE.DepthTexture(window.innerWidth, window.innerHeight),
  });
  depthTarget.texture.colorSpace = THREE.SRGBColorSpace;
  fogCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  fogScene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: depthTarget.texture },
      tDepth: { value: depthTarget.depthTexture },
      cameraNear: { value: camera.near },
      cameraFar: { value: camera.far },
      fogColor: { value: new THREE.Color(0xd7a06e) },
      sunDir: { value: new THREE.Vector3(-0.6, 0.18, -0.45).normalize() },
      invViewProj: { value: new THREE.Matrix4() },
      cameraPos: { value: new THREE.Vector3() },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tDepth;
      uniform float cameraNear;
      uniform float cameraFar;
      uniform vec3 fogColor;
      uniform vec3 sunDir;
      uniform mat4 invViewProj;
      uniform vec3 cameraPos;
      float linearDepth(float d) {
        float z = d * 2.0 - 1.0;
        return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
      }
      void main() {
        vec4 color = texture2D(tColor, vUv);
        float depth = texture2D(tDepth, vUv).x;
        vec4 clip = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 world = invViewProj * clip;
        world /= world.w;
        vec3 ray = world.xyz - cameraPos;
        float dist = length(ray);
        vec3 dir = ray / max(dist, 0.001);
        float fog = 0.0;
        float steps = 8.0;
        for (float i = 1.0; i <= 8.0; i++) {
          float t = dist * (i / steps);
          vec3 p = cameraPos + dir * t;
          float heightFog = exp(-max(p.y, 0.0) * 0.045);
          fog += heightFog * 0.012;
        }
        fog = clamp(fog * smoothstep(18.0, 140.0, dist), 0.0, 0.46);
        float scatter = pow(max(dot(dir, sunDir), 0.0), 4.0);
        vec3 litFog = mix(fogColor, vec3(1.0, 0.78, 0.52), scatter * 0.65);
        vec3 shaded = mix(color.rgb, litFog, fog);
        shaded = pow(max(shaded, vec3(0.0)), vec3(0.4545));
        gl_FragColor = vec4(shaded, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  fogQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  fogScene.add(fogQuad);
}

function render() {
  camera.updateMatrixWorld();
  const inv = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
  fogQuad.material.uniforms.invViewProj.value.copy(inv);
  fogQuad.material.uniforms.cameraPos.value.copy(camera.position);
  renderer.setRenderTarget(depthTarget);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(fogScene, fogCamera);
}

function frame() {
  const dt = Math.min(clock.getDelta(), 0.08);
  if (state.mode === "drive") {
    updatePlayer(dt);
    updateTraffic(dt);
    state.invuln = Math.max(0, state.invuln - dt);
    if (state.invuln <= 0) {
      for (const car of traffic) {
        if (boxesOverlap(player.root, car.root)) {
          beginIncident(car);
          break;
        }
      }
    }
  } else if (state.mode === "incident") {
    updateIncident(dt);
  } else if (player) {
    traffic.forEach((car) => {
      const length = road.curve.getLength();
      car.t = (car.t + (car.speed * car.dir * dt) / length + 1) % 1;
      placeOnRoad(car.root, car.t, car.lane);
    });
  }

  if (player) {
    updateCamera(dt);
    updateSunFollow();
    speedEl.textContent = String(Math.round(Math.abs(state.speed) * 3.6));
    distanceEl.textContent = (state.distance / 1000).toFixed(1);
    if (audio) {
      const rpm = 0.4 + Math.abs(state.speed) / MAX_SPEED;
      audio.engine.frequency.setTargetAtTime(48 + rpm * 90, audio.ctx.currentTime, 0.08);
      audio.filter.frequency.setTargetAtTime(280 + rpm * 700, audio.ctx.currentTime, 0.1);
      audio.engineGain.gain.setTargetAtTime(state.mode === "drive" ? 0.025 : 0.0, audio.ctx.currentTime, 0.1);
    }
    render();
  }
  requestAnimationFrame(frame);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (depthTarget) depthTarget.setSize(w, h);
}

function bindInput() {
  window.addEventListener("keydown", (event) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
    keys.add(event.code);
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  document.querySelectorAll("[data-hold]").forEach((button) => {
    const name = button.getAttribute("data-hold");
    const set = (on) => {
      hold[name] = on;
      button.classList.toggle("active", on);
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      set(true);
    });
    button.addEventListener("pointerup", () => set(false));
    button.addEventListener("pointerleave", () => set(false));
  });
  document.getElementById("start").addEventListener("click", () => {
    ensureAudio();
    audio.ctx.resume();
    menuEl.classList.add("hidden");
    hudEl.classList.remove("hidden");
    state.mode = "drive";
  });
  document.getElementById("continue").addEventListener("click", endIncident);
  window.addEventListener("resize", resize);
}

async function boot() {
  bindInput();
  setupSky();
  loaderText.textContent = "دروستکردنی شاخ و ڕێگا…";
  const curve = makeRoadCurve();
  road = { curve, samples: buildRoadSamples(curve) };
  buildTerrain();
  buildRoadMesh(road.samples);
  buildForest();
  setupFogPass();
  await loadModels();
  loaderEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  state.mode = "menu";
  frame();
}

boot().catch((error) => {
  console.error(error);
  loaderText.textContent = "هەڵەیەک ڕوویدا لە بارکردنی یارییەکە.";
});
