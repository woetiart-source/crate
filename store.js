// Crate · the record store for the Digging tab: Blender scene with baked lighting, genre shelves and bins filled live
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const V = new URL(import.meta.url).searchParams.get('v') || '1';
const host = document.getElementById('store');
const labelsEl = document.getElementById('storeLabels');
const loadEl = document.getElementById('storeLoad');
const LM_SCALE = 0.4, LM_INTENSITY = Math.PI / LM_SCALE;

/* ================= renderer, camera, post ================= */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, /iPhone|iPad|Android/.test(navigator.userAgent) ? 2.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; const EXPO = 0.8; renderer.toneMappingExposure = EXPO;
const envTex = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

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

renderer.setClearColor(0x000000, 0); host.prepend(renderer.domElement);
const scene = new THREE.Scene();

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
const D = new THREE.Vector3(0.66, 0.8, 1.1).normalize();
// layout (matches build_store.py)
const Z0 = -4.0, UW = 3.0, UH = 2.8, CT = 0.12, CM = 0.06, CIN = (UW - 2 * CT - 2 * CM) / 3, RIN = (UH - 2 * CT - CM) / 2;
const UNITS = [-3.9, -0.45, 3.0];
const BINS = [[-3.6, 1.2], [0.0, 1.75], [3.5, 1.3]];
const TH = 1.9, CD = 1.5, CH = 0.75, Y0 = TH + 0.06;
const VIEWS = { home: { target: new THREE.Vector3(0.1, 3.85, 0.3), zoom: 1.06, dir: D } };
UNITS.forEach((x, k) => { VIEWS[k] = { target: new THREE.Vector3(x, 3.6, Z0 + 0.6), zoom: 3.2, dir: new THREE.Vector3(0.22, 0.32, 1).normalize() }; });
BINS.forEach(([x, z], k) => { VIEWS[3 + k] = { target: new THREE.Vector3(x, Y0 + 0.55, z), zoom: 4.4, dir: new THREE.Vector3(0.12, 0.95, 0.85).normalize() }; });
cam.position.copy(VIEWS.home.target).addScaledVector(D, 40); cam.zoom = VIEWS.home.zoom;
const ctl = new OrbitControls(cam, renderer.domElement);
ctl.target.copy(VIEWS.home.target); ctl.enableDamping = true; ctl.dampingFactor = 0.09;
ctl.minAzimuthAngle = THREE.MathUtils.degToRad(-6); ctl.maxAzimuthAngle = THREE.MathUtils.degToRad(80);
ctl.minPolarAngle = THREE.MathUtils.degToRad(18); ctl.maxPolarAngle = THREE.MathUtils.degToRad(76);
ctl.minZoom = 0.8; ctl.maxZoom = 6; ctl.screenSpacePanning = true;
ctl.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
let view = 'home';
// multisampled buffers: post-processing otherwise drops the canvas antialiasing (jaggy edges on phones)
// phones: draw straight to the (natively antialiased) canvas. The bloom pipeline (float buffers, blur passes) is what costs frame rate there
const LITE = matchMedia('(pointer: coarse)').matches || /iPhone|iPad|Android/.test(navigator.userAgent);
let composer = null, bloom = null;
if (!LITE) {
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: renderer.capabilities.isWebGL2 ? 4 : 0, type: THREE.HalfFloatType }));
  composer.addPass(new RenderPass(scene, cam));
  bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.3, 0.5, 0.92); composer.addPass(bloom);
  composer.addPass(new OutputPass());
}
const FR = 15;
function resize() {
  const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); composer && composer.setSize(w, h);
  renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
  const a = w / h, fh = Math.max(FR, 15 / a);
  cam.left = -fh * a / 2; cam.right = fh * a / 2; cam.top = fh / 2; cam.bottom = -fh / 2; cam.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(host); resize();

/* lights for the live objects (records, covers) */
const hemi = new THREE.HemisphereLight('#ffe8cc', '#4a3826', 1.6); scene.add(hemi);
const key = new THREE.DirectionalLight('#ffd6a8', 1.2); key.position.set(-10, 8, 4); scene.add(key);

/* ================= helpers ================= */
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const L = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, ...o });
function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; }
function tex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
const TLd = new THREE.TextureLoader(); TLd.setCrossOrigin('anonymous');
const proxied = (u, w = 600) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=${w}&h=${w}&fit=cover&output=jpg&q=82`;
function loadTex(url, w) { return new Promise((res, rej) => TLd.load(url, res, undefined, () => TLd.load(proxied(url, w), res, undefined, rej))); }
function fallbackCover(r) {
  return tex(canvas(256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, r.c1 || '#8a8f7c'); gr.addColorStop(1, r.c2 || '#3e4338'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.arc(w * 0.7, h * 0.32, 66, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = '800 24px Inter Tight, Arial'; g.fillText(String(r.title || '').slice(0, 16), 14, h - 34);
    g.font = '500 15px Inter Tight, Arial'; g.globalAlpha = 0.85; g.fillText(String(r.artist || '').slice(0, 24), 14, h - 14);
  }));
}
const coverCache = new Map();
function coverMat(r) {
  const k = (r.cover || '') + '|' + r.title; if (coverCache.has(k)) return coverCache.get(k);
  const m = new THREE.MeshBasicMaterial({ color: '#f4f2ee', map: fallbackCover(r), toneMapped: false });
  if (r.cover) loadTex(r.cover, 600).then(t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; m.map = t; m.needsUpdate = true; }).catch(() => {});
  coverCache.set(k, m); return m;
}
const edge = L('#ddd7ca');
const edgeCache = new Map(); let avgN = 0;
function avgOf(url) { return new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { try { const c = canvas(8, 8, g => g.drawImage(im, 0, 0, 8, 8)); const d = c.getContext('2d').getImageData(0, 0, 8, 8).data; let r = 0, g2 = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g2 += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; res(`rgb(${r / n | 0},${g2 / n | 0},${b / n | 0})`); } catch (e) { res(null); } }; im.onerror = () => res(null); im.src = proxied(url, 16); }); }
function edgeMat(r) { const k = r && (r.cover || r.title); if (!k) return edge; if (edgeCache.has(k)) return edgeCache.get(k); const m = L(new THREE.Color(r.c1 || '#ddd7ca').multiplyScalar(0.85)); edgeCache.set(k, m); if (r.cover && avgN++ < 80) avgOf(r.cover).then(c => { if (c) m.color.set(c).multiplyScalar(0.88); }); return m; }
const SLEEVE = ['#ece7db', '#1c1c1e', '#8a7560', '#3c4b5e', '#a8433a', '#d7c9a8', '#c79a54', '#e9e4d6', '#5c5f6e', '#2b2a28'];

/* ================= load the baked store ================= */
const lmTex = {}; const NIGHT = { value: 0 }; const tinted = []; const glows = []; const named = {}; const clickables = [];
function loadLM(k) { return new Promise(res => new THREE.TextureLoader().load(`store_lm_${k}.jpg?v=${V}`, t => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.channel = 1; t.anisotropy = 8; lmTex[k] = t; res(); }, undefined, () => res())); }
function addNight(m, lmN) {
  if (!lmN) return;
  m.onBeforeCompile = sh => { sh.uniforms.lightMap2 = { value: lmN }; sh.uniforms.uNight = NIGHT;
    sh.fragmentShader = 'uniform sampler2D lightMap2;\nuniform float uNight;\n' + sh.fragmentShader.replace('vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );', 'vec4 lightMapTexel = mix( texture2D( lightMap, vLightMapUv ), texture2D( lightMap2, vLightMapUv ), uNight );'); };
  m.customProgramCacheKey = () => 'night2';
}
const slotOf = n => { let m = /^F_(unit|unitplinth|board|sign|ledge|lip)(\d)/.exec(n); if (m) return +m[2]; m = /^F_(table|tshelf|cbottom|cback|cfront|cside|cmid|placard|placardframe|milk)(\d)/.exec(n); if (m) return 3 + +m[2]; return -1; };
const ready = Promise.all(['S', 'F', 'P', 'S_n', 'F_n', 'P_n'].map(loadLM)).then(() => new Promise((res, rej) => {
  new GLTFLoader().load(`store.glb?v=${V}`, res, e => { if (e.total && loadEl) loadEl.textContent = `Winkel laden… ${Math.round(e.loaded / e.total * 100)}%`; }, rej);
})).then(gltf => {
  const root = gltf.scene; scene.add(root);
  root.traverse(o => {
    if (o.name) named[o.name] = o;
    if (!o.isMesh) return;
    const u = o.userData || {}, src = o.material; let m;
    if (u.unlit) {
      const ec = src.emissive && src.emissive.getHex() ? src.emissive.clone().multiplyScalar(Math.min(src.emissiveIntensity || 1, 1.6)) : src.color.clone();
      m = new THREE.MeshBasicMaterial({ color: ec, map: src.emissiveMap || src.map || null });
      if (o.name === 'S_street') { m.userData.day = new THREE.Color(1.05, 0.98, 0.9); m.userData.night = new THREE.Color(0.16, 0.2, 0.36); tinted.push(m); }
      else glows.push(m);
    } else {
      m = new THREE.MeshBasicMaterial({ color: src.color, map: src.map || null, lightMap: lmTex[u.lm] || null, lightMapIntensity: LM_INTENSITY });
      addNight(m, lmTex[u.lm + '_n']); cyclesLook(m, src);
    }
    o.material = m;
    const k = slotOf(o.name || o.parent?.name || ''); if (k >= 0) { o.userData.slot = k; clickables.push(o); }
  });
  buildLive(); loadEl && loadEl.remove();
});

/* ================= live content: records, covers, genre signs ================= */
let slots = []; const slotGroups = [];
function signTex(text, chalk) {
  return tex(canvas(1024, 240, (g, w, h) => {
    let fs = 128; const t = String(text || '').toUpperCase();
    g.font = `${chalk ? '700' : '800'} ${fs}px ${chalk ? '"Marker Felt","Chalkboard SE","Comic Sans MS",cursive' : '"Inter Tight",Arial'}`;
    while (g.measureText(t).width > w * 0.88 && fs > 40) { fs -= 6; g.font = g.font.replace(/\d+px/, fs + 'px'); }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (chalk) { g.fillStyle = 'rgba(255,255,255,.92)'; g.shadowColor = 'rgba(255,255,255,.4)'; g.shadowBlur = 6; }
    else { g.fillStyle = '#3d4a3a'; }
    g.fillText(t, w / 2, h / 2 + 6);
  }));
}
const recGeo = new THREE.BoxGeometry(1, 1, 1);
function sleeveColor(i, recs) { const r = recs[i % Math.max(1, recs.length)]; return (r && r.avg) || SLEEVE[(i * 7 + 3) % SLEEVE.length]; }
function buildSlot(k) {
  seed = 5 + k * 1013;
  if (slotGroups[k]) { const old = slotGroups[k]; scene.remove(old); for (let i = clickables.length - 1; i >= 0; i--) if (clickables[i].parent === old) clickables.splice(i, 1); }
  const g = new THREE.Group(); g.userData.slot = k; slotGroups[k] = g; scene.add(g);
  const s = slots[k] || { genre: '', recs: [] }; const recs = s.recs || []; const add = m => { m.userData.slot = k; clickables.push(m); g.add(m); return m; };
  if (k < 3) {
    const ux = UNITS[k];
    // spines in the six cubbies
    const n = 6 * 14, inst = new THREE.InstancedMesh(recGeo, L('#ffffff'), n); const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(0.04, 1.12, 1.1), p = new THREE.Vector3(), col = new THREE.Color();
    let i = 0;
    for (let c = 0; c < 3; c++) for (let r = 0; r < 2; r++) {
      const cx = ux - UW / 2 + CT + CIN / 2 + c * (CIN + CM), fy = CT + r * (RIN + CM);
      const cnt = 11 + Math.floor(rnd() * 4);
      for (let j = 0; j < 14; j++, i++) {
        if (j >= cnt) { mt.makeScale(0, 0, 0); inst.setMatrixAt(i, mt); continue; }
        const lean = j === cnt - 1 ? 0.18 : (rnd() - 0.5) * 0.04;
        e.set(0, 0, -lean); q.setFromEuler(e); p.set(cx - CIN / 2 + 0.07 + j * 0.056 + lean * 0.5, fy + 0.57, Z0 + 0.62);
        mt.compose(p, q, sc); inst.setMatrixAt(i, mt); inst.setColorAt(i, col.set(sleeveColor(i + k * 5, recs)));
      }
    }
    inst.instanceMatrix.needsUpdate = true; inst.instanceColor && (inst.instanceColor.needsUpdate = true); add(inst);
    // face-outs on the two ledges
    for (let j = 0; j < 2; j++) for (let c = 0; c < 3; c++) {
      const r = recs[j * 3 + c] || { title: s.genre, artist: '', c1: SLEEVE[(c + j * 3 + k) % 10], c2: '#2b2a28' };
      const e = edgeMat(r); const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.03), [e, e, e, e, coverMat(r), e]);
      m.position.set(ux - 0.95 + c * 0.95, UH + 0.12 + j * 1.2 + 0.5, Z0 + 0.24); m.rotation.x = -0.12; add(m);
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.56), new THREE.MeshBasicMaterial({ map: signTex(s.genre), transparent: true, toneMapped: false }));
    sign.position.set(ux, UH + 2.82, Z0 + 0.16); add(sign);
  } else {
    const [bx, bz] = BINS[k - 3];
    for (const side of [-1, 1]) {
      for (let j = 0; j < 16; j++) {
        const front = j === 15;
        const fr = recs[side < 0 ? 0 : 1] || recs[0], fe = front && recs.length ? edgeMat(fr) : null; const mats = fe ? [fe, fe, fe, fe, coverMat(fr), fe] : L(sleeveColor(j + (side > 0 ? 7 : 0), recs));
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.08, 1.08, 0.03), mats);
        m.position.set(bx + side * 0.66, Y0 + 0.64, bz - CD / 2 + 0.3 + j * 0.056); m.rotation.x = -0.26 - (front ? 0.06 : (rnd() - 0.5) * 0.03);
        m.userData.base = m.position.y; if (front) g.userData['front' + side] = m; add(m);
      }
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.44), new THREE.MeshBasicMaterial({ map: signTex(s.genre, true), transparent: true, toneMapped: false }));
    sign.position.set(bx, Y0 + CH + 0.62, bz - CD / 2 + 0.095); add(sign);
  }
}
function buildLive() { for (let k = 0; k < 6; k++) buildSlot(k); makeLabels(); }

/* ================= html genre labels (overview) ================= */
let labelEls = []; const anchorsOf = k => k < 3 ? new THREE.Vector3(UNITS[k], UH + 3.45, Z0 + 0.3) : new THREE.Vector3(BINS[k - 3][0], Y0 + CH + 1.2, BINS[k - 3][1] - 0.6);
function makeLabels() {
  labelsEl.innerHTML = ''; labelEls = slots.map((s, k) => {
    const el = document.createElement('button'); el.className = 'rlabel'; el.innerHTML = `<b>${String(s.genre).replace(/[<>&]/g, '')}</b>`;
    el.onclick = () => api.on.pick && api.on.pick(k); labelsEl.appendChild(el); return el;
  });
}
const v3 = new THREE.Vector3();
function placeLabels() {
  const w = host.clientWidth, h = host.clientHeight, hide = view !== 'home';
  labelEls.forEach((el, k) => { v3.copy(anchorsOf(k)).project(cam); const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`; el.style.opacity = hide ? 0 : 1; el.style.pointerEvents = hide ? 'none' : 'auto'; });
}

/* ================= camera + interaction ================= */
const tweens = []; const ease = p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
function tween(dur, fn) { return new Promise(res => tweens.push({ t0: performance.now(), dur, fn, res })); }
function flyTo(name, dur = 900) {
  const v = VIEWS[name]; if (!v) return; view = String(name);
  const t0 = ctl.target.clone(), z0 = cam.zoom, off0 = cam.position.clone().sub(ctl.target).normalize();
  return tween(dur, p => { ctl.target.lerpVectors(t0, v.target, p); const d = off0.clone().lerp(v.dir, p).normalize(); cam.position.copy(ctl.target).addScaledVector(d, 40); cam.zoom = z0 + (v.zoom - z0) * p; cam.updateProjectionMatrix(); });
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, cam);
  const hit = ray.intersectObjects(clickables, false)[0]; return hit ? hit.object.userData.slot : -1;
}
renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down) return; const d = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null; if (d > 8) return;
  const k = pick(e); if (k >= 0 && api.on.pick) api.on.pick(k);
});

/* ================= time of day (same clock as the room) ================= */
function sunElevation(d = new Date(), lat = 52.37, lon = 4.9) {
  const rad = Math.PI / 180, doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * rad, utcH = d.getUTCHours() + d.getUTCMinutes() / 60, ha = ((utcH + lon / 15) - 12) * 15 * rad;
  return Math.asin(Math.sin(lat * rad) * Math.sin(decl) + Math.cos(lat * rad) * Math.cos(decl) * Math.cos(ha)) / rad;
}
function nightTarget() {
  let m = 'auto'; try { m = (window.Room && window.Room.timeMode) || localStorage.getItem('crate:time') || 'auto'; } catch (e) {}
  if (m === 'day') return 0; if (m === 'night') return 1; return THREE.MathUtils.clamp((4 - sunElevation()) / 10, 0, 1);
}
NIGHT.value = nightTarget();

/* ================= loop ================= */

/* adaptive sharpness: keep animations at full frame rate by trading a little resolution when the phone struggles */
const MAXPR = Math.min(devicePixelRatio, LITE ? 2.5 : 2); let curPR = MAXPR; const perf = { n: 0, t0: 0, cool: 0 };
function adapt(now) {
  if (!perf.t0) { perf.t0 = now; return; } perf.n++; const span = now - perf.t0; if (span < 1000) return;
  const fps = perf.n * 1000 / span; perf.n = 0; perf.t0 = now; if (perf.cool > 0) { perf.cool--; return; }
  let np = curPR; if (fps < 48 && curPR > 1.5) np = Math.max(1.5, curPR - 0.25); else if (fps > 58.5 && curPR < MAXPR) np = Math.min(MAXPR, curPR + 0.25);
  if (np !== curPR) { curPR = np; renderer.setPixelRatio(curPR); composer && composer.setPixelRatio(curPR); resize(); perf.cool = 2; }
}
const clock = new THREE.Clock(); let pulse = null;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05), now = performance.now(), t = now / 1000;
  for (let i = tweens.length - 1; i >= 0; i--) { const tw = tweens[i]; const p = Math.min(1, (now - tw.t0) / tw.dur); tw.fn(ease(p)); if (p >= 1) { tweens.splice(i, 1); tw.res(); } }
  NIGHT.value += (nightTarget() - NIGHT.value) * Math.min(1, dt * 1.5); const nt = NIGHT.value;
  tinted.forEach(m => m.color.lerpColors(m.userData.day, m.userData.night, nt));
  hemi.intensity = 1.6 - 1.0 * nt; key.intensity = 1.2 * (1 - nt);
 if (bloom) bloom.strength = 0.3 + 0.2 * nt; renderer.toneMappingExposure = EXPO - 0.1 * nt;
  if (pulse) { const p = (now - pulse.t0) / 700; const m = pulse.m; if (p >= 1) { m.position.y = m.userData.base; pulse = null; } else m.position.y = m.userData.base + Math.sin(p * Math.PI) * 0.35; }
  if (!host.offsetParent) { perf.t0 = 0; return; }
  adapt(now);
  if (now - (loop.bgT || 0) > 1000) { loop.bgT = now; const cs = getComputedStyle(document.documentElement); drawBackdrop(...['--g1', '--g2', '--g3'].map(v => cs.getPropertyValue(v).trim() || ['#f6e6c8', '#dcc19a', '#b38f66'][['--g1', '--g2', '--g3'].indexOf(v)])); }
  ctl.update(); composer ? composer.render() : renderer.render(scene, cam); placeLabels();
}
loop();

/* ================= API ================= */
const api = {
  ready, on: {},
  setData(s) { const nx = s.slice(0, 6); while (nx.length < 6) nx.push({ genre: '', recs: [] });
    const key = JSON.stringify(nx.map(x => [x.genre, (x.recs || []).map(r => r && r.cover)])); if (key === api._key) return; api._key = key; slots = nx; ready.then(buildLive); },
  updateSlot(k, recs) { if (!slots[k]) return; const key = JSON.stringify((recs || []).map(r => r && r.cover)); if (slots[k]._key === key) return; slots[k].recs = recs; slots[k]._key = key; ready.then(() => buildSlot(k)); },
  focus(k) { return flyTo(k, 850); },
  overview() { return flyTo('home', 800); },
  // the front record of a bin hops up when the next one is pulled
  flip(k) { const g = slotGroups[k]; if (!g) return; const m = g.userData[Math.random() < 0.5 ? 'front-1' : 'front1']; if (m) pulse = { m, t0: performance.now() }; },
  view: () => view
};
window.Store = api;
window.dispatchEvent(new Event('storeready'));
