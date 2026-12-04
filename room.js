// Crate · Wouter's record corner, rendered in Blender with baked lighting, made interactive with three.js
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const host = document.getElementById('room');
const labelsEl = document.getElementById('roomLabels');
const loadEl = document.getElementById('roomLoad');
const clickables = [];
const LM_SCALE = 0.4;               // lightmaps were stored as value * LM_SCALE
const LM_INTENSITY = Math.PI / LM_SCALE;

/* ================= renderer, camera, post ================= */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, /iPhone|iPad|Android/.test(navigator.userAgent) ? 2.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const EXPO = 0.78; renderer.toneMappingExposure = EXPO;
host.prepend(renderer.domElement);
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

/* ================= "Cycles look": roughness-aware glossy reflections on the baked surfaces =================
   The lightmaps carry Cycles' diffuse light; this adds the specular half: a blurred room reflection,
   Fresnel-weighted and tinted by the light that reaches each spot (so dark corners don't shine). */
const CY_FRAG = `
#ifdef USE_ENVMAP
  #ifdef USE_LIGHTMAP
    vec3 cyIrr = lightMapTexel.rgb * lightMapIntensity * RECIPROCAL_PI;
  #else
    vec3 cyIrr = vec3(1.0);
  #endif
  float cyNdv = clamp(vCyNdv, 0.0, 1.0);
  float cyF = uF0 + (1.0 - uF0) * pow(1.0 - cyNdv, 5.0);
  vec3 cyEnv = textureCubeUV(envMap, vReflect, uRough).rgb;
  outgoingLight += cyEnv * cyIrr * cyF * uSpecK;
#endif`;
function cyclesLook(m, src) {
  if (m.envMap || !src) return;
  const r = src.roughness ?? 0.6, met = src.metalness ?? 0;
  if (r > 0.9 && met < 0.2) return;                       // fabrics, paper, plaster: stay matte
  m.envMap = envTex;
  const uni = { uRough: { value: Math.min(1, Math.max(0.06, r)) }, uF0: { value: 0.04 + 0.5 * met }, uSpecK: { value: (r < 0.4 ? 3.0 : 1.8) * (1 + met) } };
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, rd) => { prev.call(m, sh, rd); Object.assign(sh.uniforms, uni);
    sh.vertexShader = 'varying float vCyNdv;\n' + sh.vertexShader.replace('#include <envmap_vertex>', '#include <envmap_vertex>\n#ifdef USE_ENVMAP\n vCyNdv = abs(dot(normalize(-cameraToVertex), worldNormal));\n#endif');
    sh.fragmentShader = 'uniform float uRough, uF0, uSpecK;\nvarying float vCyNdv;\n' + sh.fragmentShader
      .replace('#include <envmap_pars_fragment>', '#include <envmap_pars_fragment>\n#include <cube_uv_reflection_fragment>')
      .replace('#include <envmap_fragment>', CY_FRAG); };
  m.customProgramCacheKey = () => prevKey() + '|cy';
}


// painted backdrop (bloom makes a transparent canvas go murky, so the gradient lives in the scene)
const bgCanvas = document.createElement('canvas'); bgCanvas.width = bgCanvas.height = 256;
const bgTexture = new THREE.CanvasTexture(bgCanvas); bgTexture.colorSpace = THREE.SRGBColorSpace; scene.background = bgTexture;
let bgKey = '';
function drawBackdrop(c1, c2, c3) {
  const k = c1 + c2 + c3; if (k === bgKey || !c1) return; bgKey = k;
  const g = bgCanvas.getContext('2d'), gr = g.createRadialGradient(118, 108, 0, 128, 118, 220);
  gr.addColorStop(0, c1); gr.addColorStop(0.55, c2); gr.addColorStop(1, c3); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); bgTexture.needsUpdate = true;
}
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
const VIEWS = {
  home: { target: new THREE.Vector3(1.6, 3.4, -2.4), zoom: 1.95, dir: new THREE.Vector3(0.66, 0.8, 1.1) },
  wide: { target: new THREE.Vector3(0.2, 3.6, 0.2), zoom: 1.0, dir: new THREE.Vector3(0.66, 0.8, 1.1) },
  corner: { target: new THREE.Vector3(1.8, 4.3, -2.6), zoom: 2.45, dir: new THREE.Vector3(0.55, 0.62, 1.1) },
  deck: { target: new THREE.Vector3(1.7, 3.62, -2.72), zoom: 6.2, dir: new THREE.Vector3(0.32, 1.25, 0.9) }
};
if (innerWidth / innerHeight < 0.8) VIEWS.wide.zoom = 0.86;   // tall phone screens: a bit more room around the diorama
VIEWS.home.dir.normalize(); VIEWS.wide.dir.normalize(); VIEWS.corner.dir.normalize(); VIEWS.deck.dir.normalize();
cam.position.copy(VIEWS.wide.target).addScaledVector(VIEWS.wide.dir, 40); cam.zoom = VIEWS.wide.zoom;   // start on the whole room
const ctl = new OrbitControls(cam, renderer.domElement);
ctl.target.copy(VIEWS.wide.target);
ctl.enableDamping = true; ctl.dampingFactor = 0.09;
ctl.minAzimuthAngle = THREE.MathUtils.degToRad(4); ctl.maxAzimuthAngle = THREE.MathUtils.degToRad(80);
ctl.minPolarAngle = THREE.MathUtils.degToRad(18); ctl.maxPolarAngle = THREE.MathUtils.degToRad(76);
ctl.minZoom = 0.8; ctl.maxZoom = 8; ctl.screenSpacePanning = true;
ctl.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
ctl.update();
let view = 'wide';
const baseDir = VIEWS.wide.dir.clone();
/* phone: look around by tilting/turning the phone (gyro), not by dragging */
const TILT = { ok: false, on: false, yaw: 0, pitch: 0, ty: 0, tp: 0, b0: null, g0: null, a0: null };
const COARSE = matchMedia('(pointer: coarse)').matches;
if (COARSE) {
  ctl.enableRotate = false; ctl.enablePan = false; ctl.enableZoom = false;
  const wrap = d => ((d + 540) % 360) - 180;
  window.addEventListener('deviceorientation', e => {
    if (e.beta == null) return;
    const a = e.alpha || 0; if (TILT.b0 === null) { TILT.b0 = e.beta; TILT.g0 = e.gamma; TILT.a0 = a; }
    // the rest position slowly follows the phone, so whatever angle you hold it at becomes "straight on"
    TILT.b0 += (e.beta - TILT.b0) * 0.004; TILT.g0 += (e.gamma - TILT.g0) * 0.004; TILT.a0 += wrap(a - TILT.a0) * 0.004;
    const yaw = -wrap(a - TILT.a0) + (e.gamma - TILT.g0);           // turning + sideways tilt
    TILT.ty = THREE.MathUtils.clamp(yaw, -28, 28); TILT.tp = THREE.MathUtils.clamp(e.beta - TILT.b0, -18, 18); TILT.on = true;
  });
  // iPhone: Safari only keeps the motion permission while Safari stays open, so ask as rarely as possible:
  // never when the sensor is already streaming (reload in the same session), quietly re-use an earlier "yes",
  // and never nag again after a "no"
  const D = window.DeviceOrientationEvent, KEY = 'crate:gyro';
  const mem = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const keep = v => { try { localStorage.setItem(KEY, v); } catch (e) {} };
  if (D && typeof D.requestPermission === 'function') {
    if (mem() === 'granted') D.requestPermission().then(r => { if (r === 'granted') TILT.ok = true; }).catch(() => {});   // silent if Safari still remembers
    const ask = () => {
      if (TILT.on || TILT.ok || mem() === 'denied') return;
      D.requestPermission().then(r => { keep(r); TILT.ok = r === 'granted'; }).catch(() => {});
    };
    window.addEventListener('touchend', ask, { once: true });
  }
}

// multisampled buffers: post-processing otherwise drops the canvas antialiasing (jaggy edges on phones)
// phones: draw straight to the (natively antialiased) canvas. The bloom pipeline (float buffers, blur passes) is what costs frame rate there
const LITE = matchMedia('(pointer: coarse)').matches || /iPhone|iPad|Android/.test(navigator.userAgent);
let composer = null, bloom = null;
if (!LITE) {
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: renderer.capabilities.isWebGL2 ? 4 : 0, type: THREE.HalfFloatType }));
  composer.addPass(new RenderPass(scene, cam));
  bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.26, 0.5, 0.94); composer.addPass(bloom);
  composer.addPass(new OutputPass());
}
const FR = 15;
function resize() {
  const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); composer && composer.setSize(w, h);
  renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
  const a = w / h, fh = Math.max(FR, 16 / a);
  cam.left = -fh * a / 2; cam.right = fh * a / 2; cam.top = fh / 2; cam.bottom = -fh / 2; cam.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(host); resize();

/* ================= lights (only for the live objects: records, covers) ================= */
const hemi = new THREE.HemisphereLight('#ffe6c8', '#4a3826', 1.5); scene.add(hemi);
const key = new THREE.DirectionalLight('#ffd2a0', 1.4); key.position.set(-10, 8, 2); scene.add(key);
const lampPt = new THREE.PointLight('#ff8a30', 10, 7, 1.6); lampPt.position.set(-0.6, 3.4, -2.4); scene.add(lampPt);

/* ================= helpers ================= */
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const L = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; }
function tex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function at(m, x, y, z, p = scene) { m.position.set(x, y, z); p.add(m); return m; }

/* ================= covers (real photos via proxy when needed) ================= */
const TLd = new THREE.TextureLoader(); TLd.setCrossOrigin('anonymous');
const proxied = (u, w = 1000) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=${w}&h=${w}&fit=cover&output=jpg&q=82`;
function loadTex(url, w) { return new Promise((res, rej) => TLd.load(url, res, undefined, () => TLd.load(proxied(url, w), res, undefined, rej))); }
function fallbackCover(r) {
  return tex(canvas(256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, r.c1 || '#8a8f7c'); gr.addColorStop(1, r.c2 || '#3e4338'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.1)'; g.beginPath(); g.arc(w * 0.72, h * 0.32, 70, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = '800 26px Syne, Inter Tight, Arial';
    const words = String(r.title || '').split(' '); let line = ''; const lines = [];
    words.forEach(wd => { if ((line + wd).length > 14) { lines.push(line); line = ''; } line += wd + ' '; }); lines.push(line);
    lines.slice(-3).forEach((l, i, a) => g.fillText(l.trim(), 16, h - 28 - (a.length - i) * 28 + 10));
    g.font = '500 16px Inter Tight, Arial'; g.globalAlpha = 0.85; g.fillText(String(r.artist || '').slice(0, 26), 16, h - 14);
  }));
}
const coverCache = new Map(); const coverMats = [];
function coverMaterial(r) {
  const key = (r.cover || '') + '|' + r.title; if (coverCache.has(key)) return coverCache.get(key);
  const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', map: fallbackCover(r), toneMapped: false }); coverMats.push(mat); // true-to-life cover colours, dimmed a little at night
  if (r.cover) loadTex(r.cover, 1000).then(tx => { tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = renderer.capabilities.getMaxAnisotropy(); mat.map = tx; mat.needsUpdate = true; }).catch(() => {});
  coverCache.set(key, mat); return mat;
}
const avgCache = new Map(); let avgActive = 0; const avgQueue = [];
function avgColor(url) { if (avgCache.has(url)) return avgCache.get(url); const p = new Promise(res => { avgQueue.push({ url, res }); pumpAvg(); }); avgCache.set(url, p); return p; }
function pumpAvg() {
  while (avgActive < 6 && avgQueue.length) {
    const { url, res } = avgQueue.shift(); avgActive++;
    const done = v => { avgActive--; res(v); pumpAvg(); };
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { try { const c = canvas(8, 8, g => g.drawImage(im, 0, 0, 8, 8)); const d = c.getContext('2d').getImageData(0, 0, 8, 8).data; let r = 0, g2 = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g2 += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; done(`rgb(${r / n | 0},${g2 / n | 0},${b / n | 0})`); } catch (e) { done(null); } };
    im.onerror = () => done(null); im.src = proxied(url, 16);
  }
}
const sleeveEdge = L('#ddd7ca');
// sleeve edges take the colour of the cover art (slightly deeper, like printed card stock)
const edgeCache = new Map();
function edgeMat(r) {
  const k = (r && (r.cover || r.title)) || ''; if (!k) return sleeveEdge; if (edgeCache.has(k)) return edgeCache.get(k);
  const m = L(new THREE.Color(r.c1 || '#ddd7ca').multiplyScalar(0.85)); edgeCache.set(k, m);
  if (r.cover) avgColor(r.cover).then(c => { if (c) m.color.set(c).multiplyScalar(0.88); });
  return m;
}

/* ================= layout constants (match the Blender scene) ================= */
const Z0 = -3.6;
const KX = 1.74, KZ = Z0 + 0.8, KW = 3.08, KH = 3.08, KD = 1.56, KT = 0.15, KM = 0.06, IN = (KW - 2 * KT - KM) / 2;
const TTX = KX + 0.05, TTZ = KZ, TY = KH + 0.56;
const cubs = [{ cx: KM / 2 + IN / 2, fy: KH / 2 + KM / 2 }, { cx: -(KM / 2 + IN / 2), fy: KT }, { cx: KM / 2 + IN / 2, fy: KT }];
const anchors = cubs.map(c => new THREE.Vector3(KX + c.cx, c.fy + 0.12, KZ + KD / 2 + 0.05));

/* ================= load the baked room ================= */
const named = {}; const sways = []; const tinted = []; let woofers = [], lampMat = null, flame = null, ledMat = null;
const lmTex = {};
function loadLM(k) { return new Promise(res => new THREE.TextureLoader().load(`lm_${k}.jpg?v=20261203r`, t => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.channel = 1; t.anisotropy = 8; lmTex[k] = t; res(); }, undefined, () => res())); }
// day + evening lightmaps, blended in the shader by the real time of day
const NIGHT = { value: 0 };
function addNight(m, lmN) {
  if (!lmN) return;
  m.onBeforeCompile = sh => { sh.uniforms.lightMap2 = { value: lmN }; sh.uniforms.uNight = NIGHT;
    sh.fragmentShader = 'uniform sampler2D lightMap2;\nuniform float uNight;\n' + sh.fragmentShader.replace('vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );', 'vec4 lightMapTexel = mix( texture2D( lightMap, vLightMapUv ), texture2D( lightMap2, vLightMapUv ), uNight );'); };
  m.customProgramCacheKey = () => 'night2';
}
const ready = Promise.all(['S', 'F', 'P', 'S_n', 'F_n', 'P_n'].map(loadLM)).then(() => new Promise((res, rej) => {
  new GLTFLoader().load('room.glb?v=20261203r', g => res(g), e => { if (e.total && loadEl) loadEl.textContent = `Kamer laden… ${Math.round(e.loaded / e.total * 100)}%`; }, rej);
})).then(gltf => {
  const root = gltf.scene; scene.add(root);
  root.traverse(o => {
    if (o.name) named[o.name] = o;
    if (!o.isMesh) return;
    const u = o.userData || {}; const src = o.material;
    let m;
    if (u.glass) {
      m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, roughness: 0.04, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide, envMap: envTex, envMapIntensity: 1.2 });
      o.renderOrder = 5;
    } else if (u.unlit) {
      const ec = src.emissive && src.emissive.getHex() ? src.emissive.clone().multiplyScalar(Math.min(src.emissiveIntensity || 1, 1.6)) : src.color.clone();
      m = new THREE.MeshBasicMaterial({ color: ec, map: src.emissiveMap || src.map || null });
      if (o.name === 'S_street') { m.userData.day = new THREE.Color(1.05, 0.98, 0.9); m.userData.night = new THREE.Color(0.16, 0.2, 0.36); }
      if (o.name === 'S_transom') { m.userData.day = new THREE.Color('#ffcf6a'); m.userData.night = new THREE.Color('#2c2a44'); }
      if (m.userData.day) tinted.push(m);
    } else {
      const lm = lmTex[u.lm] || null;
      m = new THREE.MeshBasicMaterial({ color: src.color, map: src.map || null, lightMap: lm, lightMapIntensity: LM_INTENSITY });
      addNight(m, lmTex[u.lm + '_n']);
      if (!u.gloss && !/^(P_armrod|P_head|P_cw|P_mirror)/.test(o.name)) cyclesLook(m, src);
      if (u.gloss) { m.envMap = envTex; m.reflectivity = o.name === 'P_mirror' ? 0.85 : 0.22; m.combine = THREE.MixOperation; }
      if (o.name.includes('_leaf') || o.name.startsWith('S_curtain')) m.side = THREE.DoubleSide;
      if (['P_armrod', 'P_head'].includes(o.name)) { m.color.set('#4a4a4a'); m.envMap = envTex; m.reflectivity = 0.35; m.combine = THREE.MixOperation; }
      if (/^(P_startstop|P_speedbtn|P_power|P_pitch|P_target|P_puck)/.test(o.name)) m.color.set('#3c3c3c');
      if (o.name === 'Plinth') m.color.set('#2a2a2a');
      if (o.name === 'P_cw') { m.envMap = envTex; m.reflectivity = 0.5; m.combine = THREE.MixOperation; }
    }
    o.material = m;
  });
  // live hooks
  lampMat = named.Lamp?.material; flame = named.Flame; ledMat = named.Led?.material;
  woofers = ['Woofer_L', 'Woofer_R'].map(n => named[n]).filter(Boolean);
  Object.keys(named).forEach(n => { if (/^Plant_[a-z0-9]+$/i.test(n)) sways.push(named[n]); });
  ['Plinth', 'Platter', 'PlatterTop'].forEach(n => { if (named[n]) { named[n].userData.act = 'tt'; clickables.push(named[n]); } });
  if (named.Knob) { named.Knob.userData.act = 'knob'; clickables.push(named.Knob); }
  if (named.Lamp) { named.Lamp.userData.act = 'lamp'; clickables.push(named.Lamp); }
  if (named.SmallLamp) { named.SmallLamp.userData.act = 'lamp'; clickables.push(named.SmallLamp); }
  buildLive(); buildWaves(); lightCandle();
  loadEl && loadEl.remove();
}).catch(e => { console.error(e); if (loadEl) loadEl.textContent = 'De 3D-kamer kon niet laden. Open de app via de online link.'; });

/* ================= live objects: halo, dust, cubby records, ledge covers, record on platter ================= */
let recG, disc, labelMesh, halo; const cubGroups = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
const ledgeSlots = []; const motes = [];
function groovesTex() {
  return tex(canvas(512, 512, g => {
    g.fillStyle = '#0c0c0c'; g.fillRect(0, 0, 512, 512);
    for (let r = 90; r < 254; r += 1.5) { g.strokeStyle = `rgba(255,255,255,${0.025 + rnd() * 0.04})`; g.lineWidth = 0.8; g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke(); }
    g.strokeStyle = 'rgba(0,0,0,.95)'; g.lineWidth = 3; [140, 175, 205, 232].forEach(r => { g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke(); });
    if (g.createConicGradient) { const cg = g.createConicGradient(0.6, 256, 256); [[0, 0], [0.07, 0.2], [0.15, 0], [0.5, 0], [0.57, 0.15], [0.65, 0], [1, 0]].forEach(([s, a]) => cg.addColorStop(s, `rgba(255,225,190,${a})`)); g.fillStyle = cg; g.beginPath(); g.arc(256, 256, 254, 0, 7); g.fill(); }
  }));
}
function buildLive() {
  cubGroups.forEach(gr => { gr.position.set(KX, 0, KZ); scene.add(gr); });
  cubs.forEach((c, k) => {
    const hit = new THREE.Mesh(new THREE.BoxGeometry(IN, IN, 0.05), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData = { act: 'cub', k }; at(hit, KX + c.cx, c.fy + IN / 2, KZ + KD / 2 + 0.02); clickables.push(hit);
  });
  // record on the platter
  recG = new THREE.Group(); at(recG, TTX - 0.2, TY + 0.057, TTZ + 0.03); recG.visible = false;
  disc = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.012, 96), [L('#0a0a0a'), new THREE.MeshPhongMaterial({ map: groovesTex(), shininess: 60, specular: '#3a2a1a' }), L('#0a0a0a')]); recG.add(disc);
  labelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.014, 64), [L('#0a0a0a'), L('#ffffff'), L('#0a0a0a')]); at(labelMesh, 0, 0.001, 0, recG);
  disc.userData.act = 'tt'; clickables.push(disc);
  // ledge slots right above the turntable (slot 0 = now playing)
  const LX = 1.79, wz = Z0 + 0.01;
  [5.55, 6.55, 7.5].forEach(y => [-0.6, 0.6].forEach(dx => {
    const s = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.95, 0.045, 2, 0.008), [sleeveEdge]);
    s.rotation.x = -0.07; at(s, LX + dx, y + 0.52, wz + 0.12); s.visible = false;
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 1.0), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.16, depthWrite: false }));
    at(sh, LX + dx + 0.03, y + 0.5, wz + 0.006); sh.visible = false; s.userData.shadow = sh;
    s.userData = { act: 'ledge', i: ledgeSlots.length, shadow: sh }; clickables.push(s); ledgeSlots.push(s);
  }));
  // lamp halo
  const glowTex = tex(canvas(128, 128, g => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,160,70,.85)'); gr.addColorStop(0.35, 'rgba(255,120,40,.3)'); gr.addColorStop(1, 'rgba(255,110,30,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }));
  halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 }));
  halo.scale.set(2.3, 2.3, 1); if (named.Lamp) { named.Lamp.getWorldPosition(halo.position); scene.add(halo); }
  // dust motes in the window light
  const pg = new THREE.BufferGeometry(); const N = 120, arr = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { arr[i * 3] = -5.8 + rnd() * 4.5; arr[i * 3 + 1] = 0.5 + rnd() * 6; arr[i * 3 + 2] = -3 + rnd() * 4; motes.push(rnd() * 6.28); }
  pg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  motes.pts = new THREE.Points(pg, new THREE.PointsMaterial({ color: '#ffd9a0', size: 0.035, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })); scene.add(motes.pts); motes.geo = pg;
  if (pending) { api.setData(pending); pending = null; }
}
const spineGeo = new RoundedBoxGeometry(0.026, 1.24, 1.22, 1, 0.008);
const spineMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
function leanRecord(mat, r) { const e = edgeMat(r); const m = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.22, 1.22), [mat, mat, e, e, e, e]); return m; }
function fillCubby(k, info) {
  const g = cubGroups[k]; while (g.children.length) { const o = g.children.pop(); if (o.isInstancedMesh) o.dispose(); }
  g.userData.pop = 0; g.userData.inst = null;
  const n = info?.count || 0; if (!n) return;
  const c = cubs[k], left = c.cx - IN / 2 + 0.05, fy = c.fy;
  const max = k === 0 ? 44 : k === 1 ? 32 : 26, N = Math.min(n, max), sp = info.spines || [];
  const inst = new THREE.InstancedMesh(spineGeo, spineMat, N);
  const o = new THREE.Object3D(), col = new THREE.Color(); const base = []; const shade = 0.78;
  for (let i = 0; i < N; i++) {
    const a = k === 0 ? 0.05 + (i / N) * 0.14 : 0.03 + rnd() * 0.035;
    o.position.set(left + i * 0.029 + Math.sin(a) * 0.62, fy + Math.cos(a) * 0.62, 0.05 + (rnd() - 0.5) * 0.05);
    o.rotation.set(0, (rnd() - 0.5) * 0.025, -a); o.updateMatrix(); inst.setMatrixAt(i, o.matrix); base.push(o.matrix.clone());
    col.set(sp[i]?.color || '#ddd').multiplyScalar(shade); inst.setColorAt(i, col);
    if (sp[i]?.cover) avgColor(sp[i].cover).then(v => { if (!v || !inst.instanceColor) return; col.set(v).multiplyScalar(shade); inst.setColorAt(i, col); inst.instanceColor.needsUpdate = true; });
  }
  inst.userData = { act: 'cub', k, base }; clickables.push(inst); g.add(inst); g.userData.inst = inst;
  const endX = left + N * 0.029;
  (info.lean || []).slice(0, k === 1 ? 2 : 1).forEach((r, j) => {
    const m = leanRecord(coverMaterial(r), r); const a = k === 1 ? 0.5 + j * 0.14 : 0.3;
    m.rotation.set(0, 0, -a); at(m, Math.min(endX + 0.1 + j * 0.25, c.cx + IN / 2 - 0.35) + Math.sin(a) * 0.6, fy + Math.cos(a) * 0.61, 0.04, g);
    m.userData = { act: 'cub', k }; clickables.push(m);
  });
  if (k === 2 && info.feat) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 0.045), [edgeMat(info.feat), edgeMat(info.feat), edgeMat(info.feat), edgeMat(info.feat), coverMaterial(info.feat), edgeMat(info.feat)]);
    f.rotation.set(-0.1, 0.42, 0.05); at(f, c.cx + IN / 2 - 0.48, fy + 0.6, 0.18, g); f.userData = { act: 'cub', k }; clickables.push(f);
  }
}
function popCubby(k) { const g = cubGroups[k]; if (g) g.userData.pop = performance.now(); }

/* ================= camera moves ================= */
function flyTo(name, dur = 900) {
  const v = VIEWS[name]; if (!v) return; view = name;
  const t0 = ctl.target.clone(), z0 = cam.zoom, off0 = COARSE ? baseDir.clone() : cam.position.clone().sub(ctl.target).normalize();
  return tween(dur, p => {
    ctl.target.lerpVectors(t0, v.target, p);
    const dir = off0.clone().lerp(v.dir, p).normalize(); baseDir.copy(dir); cam.position.copy(ctl.target).addScaledVector(dir, 40);
    cam.zoom = z0 + (v.zoom - z0) * p; cam.updateProjectionMatrix();
  });
}

/* ================= interaction ================= */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, cam);
  const hit = ray.intersectObjects(clickables, false).find(h => h.object.visible !== false);
  return hit ? hit.object.userData : null;
}
renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down) return; const d = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null; if (d > 8) return;
  const u = pick(e); if (!u) return;
  if (u.act === 'lamp') { lamp.on = !lamp.on; lamp.bump = performance.now(); return; }
  if (u.act === 'tt') { if (view !== 'deck') { flyTo('deck'); api.on.ttzoom && api.on.ttzoom(); return; } }
  if (u.act === 'cub') popCubby(u.k);
  api.on[u.act] && api.on[u.act](u.act === 'cub' ? u.k : u.act === 'ledge' ? u.i : undefined);
});
let hoverT = 0;
renderer.domElement.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse' || performance.now() - hoverT < 60) return; hoverT = performance.now(); renderer.domElement.style.cursor = pick(e) ? 'pointer' : 'grab'; });

/* ================= labels ================= */
let labelEls = []; const v3 = new THREE.Vector3();
function placeLabels() {
  const w = host.clientWidth, h = host.clientHeight; const hide = view === 'deck' || cam.zoom < 1.5;
  labelEls.forEach((el, k) => { if (!el) return; v3.copy(anchors[k]).project(cam); const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; el.style.opacity = hide || x < 0 || x > w || y < 0 || y > h ? 0 : 1; el.style.pointerEvents = hide ? 'none' : 'auto'; });
}


/* ================= real-time day / evening ================= */
let timeMode = (() => { try { return localStorage.getItem('crate:time') || 'auto'; } catch (e) { return 'auto'; } })();
function sunElevation(d = new Date(), lat = 52.37, lon = 4.9) {
  const rad = Math.PI / 180, doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * rad;
  const utcH = d.getUTCHours() + d.getUTCMinutes() / 60;
  const ha = ((utcH + lon / 15) - 12) * 15 * rad;
  return Math.asin(Math.sin(lat * rad) * Math.sin(decl) + Math.cos(lat * rad) * Math.cos(decl) * Math.cos(ha)) / rad;
}
function nightTarget() {
  if (timeMode === 'day') return 0; if (timeMode === 'night') return 1;
  const e = sunElevation(); return THREE.MathUtils.clamp((4 - e) / 10, 0, 1); // fades between +4° and -6° (civil dusk)
}
NIGHT.value = nightTarget();

/* ================= background gradient that follows the time of day ================= */
const BG = [ // [centre, mid, edge] for day, dusk, night
  ['#f6e6c8', '#dcc19a', '#b38f66'],
  ['#f6c08e', '#c98a74', '#6b4b63'],
  ['#4a3f5c', '#262a44', '#11162a']];
const _c = [new THREE.Color(), new THREE.Color(), new THREE.Color()], _a = new THREE.Color(), _b = new THREE.Color();
let lastBg = -1;
function paintBg(nt) {
  if (Math.abs(nt - lastBg) < 0.004) return; lastBg = nt;
  const seg = nt < 0.5 ? 0 : 1, f = nt < 0.5 ? nt / 0.5 : (nt - 0.5) / 0.5;
  for (let i = 0; i < 3; i++) { _a.set(BG[seg][i]); _b.set(BG[seg + 1][i]); _c[i].lerpColors(_a, _b, f); }
  const rs = document.documentElement.style; ['--g1', '--g2', '--g3'].forEach((v, i) => rs.setProperty(v, '#' + _c[i].getHexString()));
  drawBackdrop('#' + _c[0].getHexString(), '#' + _c[1].getHexString(), '#' + _c[2].getHexString());
  const tod = nt > 0.5 ? 'night' : 'day'; if (document.documentElement.dataset.tod !== tod) document.documentElement.dataset.tod = tod;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = '#' + _c[0].getHexString();
}

/* ================= speaker sound waves + candle ================= */
const notes = []; window.__notes = notes; let noteSrc = [], noteTex = [], nextNote = 0;
function buildWaves() {
  noteTex = ['\u266A', '\u266B', '\u266C'].map(ch => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');
    g.font = 'bold 96px "Apple Symbols","Segoe UI Symbol","Noto Sans Symbols2",serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(255,170,80,.9)'; g.shadowBlur = 14; g.fillStyle = '#fff3d6'; g.fillText(ch, 64, 68);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  });
  noteSrc = woofers.map(w => { const box = new THREE.Box3().setFromObject(w); return { c: box.getCenter(new THREE.Vector3()), z: box.max.z, r: box.getSize(new THREE.Vector3()).x / 2 }; });
  for (let i = 0; i < 16; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: noteTex[i % 3], transparent: true, depthWrite: false, depthTest: false, opacity: 0, toneMapped: false }));
    sp.visible = false; sp.renderOrder = 6; sp.userData = { t0: -1 }; scene.add(sp); notes.push(sp);
  }
}
function spawnNote(t) {
  if (!noteSrc.length) return; const sp = notes.find(n => n.userData.t0 < 0); if (!sp) return;
  const src = noteSrc[Math.floor(Math.random() * noteSrc.length)];
  sp.material.map = noteTex[Math.floor(Math.random() * 3)];
  sp.userData = { t0: t, life: 2.8 + Math.random() * 1.2, x: src.c.x + (Math.random() - 0.5) * src.r, y: src.c.y + src.r * 0.4, z: src.z + 0.15, dx: (Math.random() - 0.5) * 1.6, ph: Math.random() * 6, sz: 0.95 + Math.random() * 0.35, rot: (Math.random() - 0.5) * 0.6 };
  sp.visible = true;
}
function updateNotes(t) {
  if (playing && t > nextNote) { spawnNote(t); nextNote = t + 0.35 + Math.random() * 0.4; }
  notes.forEach(sp => { const u = sp.userData; if (u.t0 < 0) return; const p = (t - u.t0) / u.life;
    if (p >= 1) { u.t0 = -1; sp.visible = false; return; }
    sp.position.set(u.x + u.dx * p + Math.sin(t * 2.2 + u.ph) * 0.12, u.y + p * 3.6, u.z + p * 0.8);
    sp.material.rotation = u.rot + Math.sin(t * 2.6 + u.ph) * 0.25;
    sp.material.opacity = Math.min(1, p * 6) * Math.pow(1 - p, 0.6) * 0.95;
    sp.scale.setScalar(u.sz * (0.6 + Math.min(1, p * 4) * 0.4)); });
}
let candleGlow = null;
function lightCandle() {
  const lift = o => { if (o) o.position.y += 0.27; };
  lift(scene.getObjectByName('P_wax')); lift(flame);
  if (flame) {
    flame.scale.set(1.5, 1.5, 1.5); flame.userData.s = 1.5;
    flame.updateWorldMatrix(true, false); const wp = flame.getWorldPosition(new THREE.Vector3());
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,200,120,1)'); gr.addColorStop(0.35, 'rgba(255,150,60,.45)'); gr.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    candleGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    candleGlow.position.copy(wp).add(new THREE.Vector3(0, 0.04, 0)); candleGlow.scale.setScalar(0.7); scene.add(candleGlow);
  }
}

/* ================= the "Digging" door: opens into the record store ================= */
let door = null;
function setupDoor() {
  const doors = []; scene.traverse(o => { if (o.isMesh && /^F_benchdoor/.test(o.name)) doors.push(o); });
  if (!doors.length) return;
  const bb = d => new THREE.Box3().setFromObject(d);
  const d = doors.sort((a, b) => bb(b).getCenter(new THREE.Vector3()).x - bb(a).getCenter(new THREE.Vector3()).x)[0];
  const box = bb(d), c = box.getCenter(new THREE.Vector3());
  const pivot = new THREE.Group(); pivot.position.set(box.max.x - 0.02, c.y, box.max.z - 0.02); scene.add(pivot); pivot.attach(d);
  let knob = null, best = 9; scene.traverse(o => { if (o.isMesh && /^P_knob/.test(o.name)) { const p = o.getWorldPosition(new THREE.Vector3()); const dd = p.distanceTo(c); if (dd < best) { best = dd; knob = o; } } });
  if (knob && best < 1.2) pivot.attach(knob);
  // little enamel sign on the door
  const cv = canvas(512, 200, (g, w, h) => {
    g.fillStyle = '#2f3a2c'; const r = 90; g.beginPath(); g.roundRect(8, 8, w - 16, h - 16, r); g.fill();
    g.strokeStyle = '#e9c46a'; g.lineWidth = 8; g.beginPath(); g.roundRect(22, 22, w - 44, h - 44, r - 14); g.stroke();
    g.fillStyle = '#f6e7c6'; g.font = '800 76px "Inter Tight", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('DIGGING', w / 2, h / 2 + 4);
  });
  const sw = Math.min(1.0, (box.max.x - box.min.x) * 0.78);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sw * 200 / 512), new THREE.MeshBasicMaterial({ map: tex(cv), transparent: true }));
  sign.position.set(c.x, c.y + 0.35, box.max.z + 0.012); pivot.attach(sign);
  // warm light waiting behind the door
  const glowC = canvas(128, 128, (g, w, h) => { const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(255,236,196,1)'); gr.addColorStop(0.5, 'rgba(255,180,100,.8)'); gr.addColorStop(1, 'rgba(255,140,60,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry((box.max.x - box.min.x) * 1.1, (box.max.y - box.min.y) * 1.05), new THREE.MeshBasicMaterial({ map: tex(glowC), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  glow.position.set(c.x, c.y, box.min.z - 0.25); scene.add(glow);
  [d, sign].concat(knob ? [knob] : []).forEach(o => { o.userData.act = 'dig'; clickables.push(o); });
  door = { pivot, glow, c, open: 0 };
  VIEWS.door = { target: new THREE.Vector3(c.x, c.y, c.z), zoom: 7.5, dir: new THREE.Vector3(0.12, 0.18, 1).normalize() };
}
async function openDoor() {
  if (!door || door.busy) return; door.busy = true;
  flyTo('door', 750);
  await tween(700, p => { door.pivot.rotation.y = p * 1.85; door.glow.material.opacity = p; });
  api.on.dig && api.on.dig(); door.busy = false;
}
function closeDoor() { if (!door) return; door.pivot.rotation.y = 0; door.glow.material.opacity = 0; flyTo('wide', 10); }
/* ================= tweens + loop ================= */
const tweens = []; const ease = p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
function tween(dur, fn, e = ease) { return new Promise(res => tweens.push({ t0: performance.now(), dur, fn, res, e })); }
const lamp = { on: true, cur: 1 };
let playing = false, armTarget = 0, spinV = 0, waveAmp = 0;

/* adaptive sharpness: keep animations at full frame rate by trading a little resolution when the phone struggles */
const MAXPR = Math.min(devicePixelRatio, LITE ? 2.5 : 2); let curPR = MAXPR; const perf = { n: 0, t0: 0, cool: 0 };
function adapt(now) {
  if (!perf.t0) { perf.t0 = now; return; } perf.n++; const span = now - perf.t0; if (span < 1000) return;
  const fps = perf.n * 1000 / span; perf.n = 0; perf.t0 = now; if (perf.cool > 0) { perf.cool--; return; }
  let np = curPR; if (fps < 48 && curPR > 1.5) np = Math.max(1.5, curPR - 0.25); else if (fps > 58.5 && curPR < MAXPR) np = Math.min(MAXPR, curPR + 0.25);
  if (np !== curPR) { curPR = np; renderer.setPixelRatio(curPR); composer && composer.setPixelRatio(curPR); resize(); perf.cool = 2; }
}
const clock = new THREE.Clock(), mo = new THREE.Matrix4(), tmpM = new THREE.Matrix4();
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05), now = performance.now(), t = now / 1000;
  for (let i = tweens.length - 1; i >= 0; i--) { const tw = tweens[i]; const p = Math.min(1, (now - tw.t0) / tw.dur); tw.fn(tw.e(p)); if (p >= 1) { tweens.splice(i, 1); tw.res(); } }
  spinV += ((playing ? 3.49 : 0) - spinV) * Math.min(1, dt * 2.5);
  if (named.PlatterPivot) named.PlatterPivot.rotation.y -= spinV * dt;
  if (recG) recG.rotation.y -= spinV * dt;
  if (named.ArmPivot) { const a = named.ArmPivot; a.rotation.y += (armTarget - a.rotation.y) * Math.min(1, dt * 3); }
  if (ledMat) ledMat.color.set(spinV > 0.3 ? '#ff3a1a' : '#4a0d06');
  const kick = playing ? Math.pow(Math.max(0, Math.sin(t * Math.PI * 4.1)), 8) : 0, hat = playing ? Math.pow(Math.max(0, Math.sin(t * Math.PI * 8.2 + 1.2)), 10) * 0.35 : 0;
  const beat = kick + hat;
  woofers.forEach(w => { if (w.userData.z0 === undefined) w.userData.z0 = w.position.z; w.position.z = w.userData.z0 + beat * 0.08; w.scale.setScalar(1 + kick * 0.09); });
  lamp.cur += ((lamp.on ? 1 : 0) - lamp.cur) * Math.min(1, dt * 4);
  if (lampMat) { if (!lampMat.userData.c0) lampMat.userData.c0 = lampMat.color.clone(); lampMat.color.copy(lampMat.userData.c0).multiplyScalar(0.25 + 0.75 * lamp.cur + beat * 0.15); }
  if (lamp.bump && named.Lamp) { const p = Math.min(1, (now - lamp.bump) / 500); const s = 1 + Math.sin(p * Math.PI * 3) * (1 - p) * 0.12; named.Lamp.scale.set(s, 1 / s, s); if (p >= 1) lamp.bump = 0; }
  if (flame) { const fs = flame.userData.s || 1; flame.scale.y = fs * (1 + Math.sin(t * 11) * 0.15 + (Math.random() - 0.5) * 0.08); }
  if (candleGlow) { const f = 0.85 + Math.sin(t * 9) * 0.06 + (Math.random() - 0.5) * 0.06; candleGlow.material.opacity = (0.55 + 0.4 * NIGHT.value) * f; candleGlow.scale.setScalar(0.62 * f + 0.25 * NIGHT.value); }
  updateNotes(t);
  sways.forEach((g, i) => { g.rotation.z = Math.sin(t * 0.8 + i) * 0.035; g.rotation.x = Math.cos(t * 0.6 + i) * 0.025; });
  if (motes.geo) { const a = motes.geo.attributes.position; for (let i = 0; i < a.count; i++) { const ph = motes[i]; a.setY(i, a.getY(i) + Math.sin(t * 0.3 + ph) * 0.0015 + 0.0006); a.setX(i, a.getX(i) + Math.cos(t * 0.25 + ph) * 0.001); if (a.getY(i) > 6.6) a.setY(i, 0.4); } a.needsUpdate = true; }
  cubGroups.forEach(g => { const inst = g.userData.inst; if (!inst || !g.userData.pop) return; const p = (now - g.userData.pop) / 900; const base = inst.userData.base;
    for (let i = 0; i < base.length; i++) { const q = Math.max(0, Math.min(1, p * 1.6 - i * 0.02)); const hop = Math.sin(q * Math.PI) * 0.18 * (1 - q * 0.3); tmpM.makeTranslation(0, hop, hop * 0.3); mo.multiplyMatrices(tmpM, base[i]); inst.setMatrixAt(i, mo); }
    inst.instanceMatrix.needsUpdate = true; if (p > 1.6) { g.userData.pop = 0; base.forEach((m, i) => inst.setMatrixAt(i, m)); inst.instanceMatrix.needsUpdate = true; } });
  const d = new Date();
  if (named.ClockM) named.ClockM.rotation.z = -(d.getMinutes() + d.getSeconds() / 60) / 60 * Math.PI * 2;
  if (named.ClockH) named.ClockH.rotation.z = -((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2;
  NIGHT.value += (nightTarget() - NIGHT.value) * Math.min(1, dt * 1.5); const nt = NIGHT.value;
  tinted.forEach(m => m.color.lerpColors(m.userData.day, m.userData.night, nt)); paintBg(nt);
  hemi.intensity = 1.5 - 1.1 * nt; key.intensity = 1.4 * (1 - nt); lampPt.intensity = (10 + 8 * nt) * lamp.cur;
  if (halo) halo.material.opacity = (0.28 + 0.3 * nt) * lamp.cur + beat * 0.08;
 if (bloom) bloom.strength = 0.26 + 0.14 * nt; renderer.toneMappingExposure = EXPO - 0.12 * nt;
  if (motes.geo) motes.pts.material.opacity = 0.55 * (1 - nt);
  const cb = 0.96 - 0.3 * nt; coverMats.forEach(m => m.color.setRGB(cb, cb * (1 - 0.04 * nt), cb * (1 - 0.1 * nt)));
  if (!host.offsetParent) { perf.t0 = 0; return; }
  adapt(now);
  if (COARSE) {
    const k = Math.min(1, dt * 5); TILT.yaw += (TILT.ty - TILT.yaw) * k; TILT.pitch += (TILT.tp - TILT.pitch) * k;
    const d = baseDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(TILT.yaw * 0.9));
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), d).normalize();
    d.applyAxisAngle(right, THREE.MathUtils.degToRad(-TILT.pitch * 0.7)); if (d.y < 0.25) d.y = 0.25; d.normalize();
    cam.position.copy(ctl.target).addScaledVector(d, 40); cam.lookAt(ctl.target);
  } else ctl.update();
  ctl.target.x = THREE.MathUtils.clamp(ctl.target.x, -5, 5.5); ctl.target.y = THREE.MathUtils.clamp(ctl.target.y, 1, 7.5); ctl.target.z = THREE.MathUtils.clamp(ctl.target.z, -3, 3);
  composer ? composer.render() : renderer.render(scene, cam); placeLabels();
}
loop();

/* ================= API ================= */
const ledgeRecs = []; let pending = null;
function setLedge(i, r) { const s = ledgeSlots[i]; if (!s) return; ledgeRecs[i] = r || null; s.visible = !!r; s.userData.shadow.visible = !!r; if (r) { const e = edgeMat(r); s.material = [e, e, e, e, coverMaterial(r), e]; } }
const api = {
  on: {},
  setData(data) {
    if (!recG) { pending = data; return; }
    const { cubs: list = [], ledge = [] } = data;
    labelEls.forEach(e => e && e.remove()); labelEls = [];
    for (let i = clickables.length - 1; i >= 0; i--) { if (cubGroups.includes(clickables[i].parent)) clickables.splice(i, 1); }
    list.forEach((info, k) => {
      fillCubby(k, info); if (!info?.genre) return;
      const b = document.createElement('button'); b.className = 'rlabel'; b.type = 'button';
      b.innerHTML = '<b></b><span></span>'; b.querySelector('b').textContent = info.genre; b.querySelector('span').textContent = info.count;
      b.onclick = () => { popCubby(k); api.on.cub && api.on.cub(k); }; labelsEl.appendChild(b); labelEls[k] = b;
    });
    for (let i = 1; i < ledgeSlots.length; i++) setLedge(i, ledge[i - 1]);
  },
  async putOnDeck(r, k) {
    await ready; if (!recG) return;
    const mat = coverMaterial(r);
    flyTo('corner', 700);
    if (k >= 0) popCubby(k);
    if (recG.visible) { playing = false; armTarget = 0; await tween(380, p => { recG.position.y = TY + 0.057 + p * 0.6; recG.scale.setScalar(1 - p * 0.5); }); recG.visible = false; recG.position.y = TY + 0.057; recG.scale.setScalar(1); }
    const se = edgeMat(r); const sleeve = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.22, 0.045), [se, se, se, se, mat, mat]); scene.add(sleeve);
    const start = k >= 0 && anchors[k] ? anchors[k].clone().add(new THREE.Vector3(0, 0.7, 0.3)) : new THREE.Vector3(KX + 2.6, 1.2, KZ + 3);
    const H = new THREE.Vector3(KX - 0.15, KH + 2.0, KZ + 1.1), ctrl = start.clone().lerp(H, 0.5).add(new THREE.Vector3(0, 2, 0.6));
    sleeve.position.copy(start); sleeve.scale.setScalar(k >= 0 ? 0.6 : 0.3); const s0 = sleeve.scale.x;
    await tween(950, p => { const a = start.clone().lerp(ctrl, p), b = ctrl.clone().lerp(H, p); sleeve.position.copy(a.lerp(b, p)); sleeve.rotation.set(-0.1 * p, 0.55 * p, 0.3 * Math.sin(p * Math.PI)); sleeve.scale.setScalar(s0 + (1 - s0) * p); });
    await tween(240, p => { sleeve.scale.setScalar(1 + Math.sin(p * Math.PI) * 0.06); }, x => x);
    const dsk = new THREE.Group(); dsk.add(disc.clone()); const lb = labelMesh.clone(); lb.material = [labelMesh.material[0], mat, labelMesh.material[2]]; dsk.add(lb);
    dsk.rotation.set(Math.PI / 2, 0, 0); const holder = new THREE.Group(); holder.position.copy(H); holder.rotation.copy(sleeve.rotation); holder.add(dsk); scene.add(holder);
    dsk.position.set(0, 0, -0.03);
    await tween(620, p => { dsk.position.x = p * 0.9; dsk.rotation.y = p * 2; });
    const wp = new THREE.Vector3(); dsk.getWorldPosition(wp); const wq = new THREE.Quaternion(); dsk.getWorldQuaternion(wq);
    holder.remove(dsk); scene.remove(holder); dsk.position.copy(wp); dsk.quaternion.copy(wq); scene.add(dsk);
    const target = new THREE.Vector3(); recG.getWorldPosition(target); const flat = new THREE.Quaternion();
    const slot = ledgeSlots[0], sp = slot.position.clone(), sq = new THREE.Quaternion().setFromEuler(slot.rotation);
    const p0 = sleeve.position.clone(), q0 = sleeve.quaternion.clone(), sc0 = sleeve.scale.x;
    flyTo('deck', 1300);
    await tween(900, p => {
      dsk.position.lerpVectors(wp, target, p); dsk.position.y += Math.sin(p * Math.PI) * 0.45; dsk.quaternion.slerpQuaternions(wq, flat, p);
      sleeve.position.lerpVectors(p0, sp, p); sleeve.position.y += Math.sin(p * Math.PI) * 0.55; sleeve.quaternion.slerpQuaternions(q0, sq, p); sleeve.scale.setScalar(sc0 + (0.95 / 1.22 - sc0) * p);
    });
    scene.remove(dsk); scene.remove(sleeve);
    labelMesh.material = [labelMesh.material[0], mat, labelMesh.material[2]]; recG.visible = true; setLedge(0, r);
    await tween(320, p => { recG.position.y = TY + 0.057 + Math.sin(p * Math.PI) * 0.06; }, x => x);
    armTarget = -0.5; await tween(700, () => {});
  },
  setPlaying(on) { playing = !!on && !!recG && recG.visible; if (recG && recG.visible) armTarget = -0.5; },
  openDoor, closeDoor,
  clearDeck() { if (recG) recG.visible = false; playing = false; armTarget = 0; },
  home() { flyTo('home'); },
  recenter() { const D = window.DeviceOrientationEvent; if (COARSE && !TILT.on && D && typeof D.requestPermission === 'function') D.requestPermission().then(r => { try { localStorage.setItem('crate:gyro', r); } catch (e) {} }).catch(() => {});
    TILT.b0 = null; TILT.ty = TILT.tp = 0; return flyTo(view === 'cub' ? 'home' : view, 700); },
  wide() { flyTo('wide'); },
  zoomDeck() { flyTo('deck'); },
  focusCubby(k) { const a = anchors[k]; if (!a) return; VIEWS.cub = { target: a.clone().add(new THREE.Vector3(0, 0.7, 0)), zoom: 3.4, dir: VIEWS.home.dir }; flyTo('cub', 750); },
  ledgeRec(i) { return ledgeRecs[i]; },
  setTimeMode(m) { timeMode = m; try { localStorage.setItem('crate:time', m); } catch (e) {} },
  get timeMode() { return timeMode; },
  get isNight() { return NIGHT.value > 0.5; },
  get view() { return view; }
};
window.Room = api;
window.dispatchEvent(new Event('roomready'));
