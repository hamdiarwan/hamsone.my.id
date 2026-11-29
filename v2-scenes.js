import * as THREE from './assets/vendor/three.module.min.js';
import { createToyKit } from './hamdi-avatar.js';

// One WebGL context paints every small toy scene, then blits each frame into
// that scene's 2D canvas. Offscreen scenes cost nothing; a failed context
// leaves the static SVG icons and plain tabs in place.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const compact = matchMedia('(max-width: 700px)');
const INK = '#25343b', NAVY = '#33474a', CREAM = '#f8f0de', GREEN = '#bce784', LEAF = '#8fb567', WOOD = '#c3a67c';
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const ease = t => t * t * (3 - 2 * t);
const views = [];
let renderer, kit, frame = 0, last = 0;

function lights(scene) {
  scene.add(new THREE.HemisphereLight('#fff7e6', '#a9b7ae', 2.4));
  const sun = new THREE.DirectionalLight('#fff6de', 3.2);
  sun.position.set(-3, 8, 5);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#d9f8dc', 1.2);
  fill.position.set(5, 3, -3);
  scene.add(fill);
}
function blob(parent, width, depth, y = 0) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(24,45,54,.28)'); gradient.addColorStop(1, 'rgba(24,45,54,0)');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2; mesh.position.y = y; parent.add(mesh);
  return mesh;
}
function flat(parent, triangles, color) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles.flat(2), 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.8, side: THREE.DoubleSide, flatShading: true }));
  parent.add(mesh);
  return mesh;
}

// ---- Toy emblems, in the same palette and proportions as the desk scene ----
function discord(g) {
  const { box, ball, cylinder } = kit;
  box(g, [1.9, 1.3, 0.8], NAVY, [0, 0, 0], 0.36);
  for (const side of [-1, 1]) {
    box(g, [0.5, 0.5, 0.6], NAVY, [side * 0.62, -0.62, 0], 0.2).rotation.z = side * 0.35;
    ball(g, [0.2, 0.26, 0.09], GREEN, [side * 0.38, 0.02, 0.4]);
    cylinder(g, 0.035, 0.035, 0.3, LEAF, [side * 0.5, 0.78, 0]).rotation.z = side * -0.3;
    ball(g, [0.09, 0.09, 0.09], GREEN, [side * 0.56, 0.96, 0]);
  }
  box(g, [0.5, 0.07, 0.05], CREAM, [0, -0.32, 0.41], 0.03);
}
function plane(g) {
  const N = [1.25, -0.05, 0], K = [-0.75, -0.55, 0];
  flat(g, [[N, [-0.95, 0.22, 0.95], [-0.95, 0.22, 0.2]], [N, [-0.95, 0.22, -0.2], [-0.95, 0.22, -0.95]]], CREAM);
  flat(g, [[N, [-0.95, 0.22, 0.2], K], [N, K, [-0.95, 0.22, -0.2]]], GREEN);
  g.rotation.set(0.5, 0, 0.2);
}
function telegram(g) {
  kit.cylinder(g, 1.08, 1.08, 0.34, NAVY, [0, 0, 0]).rotation.x = Math.PI / 2;
  const craft = new THREE.Group(); craft.position.set(-0.06, -0.04, 0.34); craft.scale.setScalar(0.74); g.add(craft); plane(craft);
  return { craft };
}
function whatsapp(g) {
  const { ball, mesh, limb } = kit;
  ball(g, [1.02, 0.98, 0.5], GREEN, [0, 0.08, 0]);
  const tail = mesh(g, new THREE.ConeGeometry(0.3, 0.6, 16), GREEN, [-0.72, -0.72, 0]);
  tail.rotation.z = 2.4; tail.scale.z = 0.7;
  const phone = new THREE.Group(); phone.position.set(0, 0.08, 0.46); phone.rotation.z = -0.75; g.add(phone);
  limb(phone, [-0.38, 0, 0], [0.38, 0, 0], 0.085, CREAM);
  for (const side of [-1, 1]) ball(phone, [0.2, 0.16, 0.13], CREAM, [side * 0.46, 0.1, 0.02]);
  // Same handset on the back, so the bubble never turns into a blank blob.
  const back = phone.clone(); back.position.z = -0.46; back.rotation.set(0, Math.PI, 0.75); g.add(back);
}
function website(g) {
  const { box, ball, mesh } = kit;
  box(g, [2.1, 1.5, 0.22], CREAM, [0, 0, 0], 0.1);
  box(g, [2.1, 0.32, 0.24], NAVY, [0, 0.59, 0.005], 0.1);
  [GREEN, '#e4d49a', '#7b9e96'].forEach((color, i) => ball(g, [0.055, 0.055, 0.04], color, [-0.84 + i * 0.17, 0.59, 0.13]));
  box(g, [0.78, 0.62, 0.06], GREEN, [-0.5, -0.02, 0.12], 0.05);
  for (let i = 0; i < 3; i++) box(g, [0.82 - i * 0.2, 0.09, 0.05], '#c9cdbc', [0.5 - i * 0.1, 0.2 - i * 0.2, 0.12], 0.03);
  box(g, [1.82, 0.11, 0.05], NAVY, [0, -0.53, 0.12], 0.04);
  const cursor = mesh(g, new THREE.ConeGeometry(0.16, 0.42, 4), INK, [0.72, -0.5, 0.42]);
  cursor.rotation.set(0.3, 0, 0.6);
  return { cursor };
}
function robot(parent) {
  const { box, ball, cylinder } = kit;
  const bot = new THREE.Group(); parent.add(bot);
  box(bot, [0.62, 0.54, 0.48], '#c2dc9a', [0, 0.36, 0], 0.14);
  const head = new THREE.Group(); head.position.y = 0.9; bot.add(head);
  box(head, [0.7, 0.54, 0.52], '#e9eddb', [0, 0, 0], 0.15);
  box(head, [0.52, 0.26, 0.05], '#334d4e', [0, 0.02, 0.27], 0.06);
  for (const x of [-0.12, 0.12]) ball(head, [0.045, 0.06, 0.02], '#c7ef90', [x, 0.03, 0.3]);
  cylinder(head, 0.03, 0.03, 0.2, '#687d69', [0, 0.36, 0]);
  ball(head, [0.085, 0.085, 0.085], GREEN, [0, 0.5, 0]);
  const arms = [-1, 1].map(side => {
    const arm = new THREE.Group(); arm.position.set(side * 0.37, 0.5, 0); bot.add(arm);
    box(arm, [0.13, 0.36, 0.15], '#e9eddb', [0, -0.15, 0], 0.06);
    return arm;
  });
  for (const x of [-0.16, 0.16]) box(bot, [0.2, 0.14, 0.3], NAVY, [x, 0.05, 0.03], 0.05);
  return { bot, head, arms };
}

function addView(canvas, build, options = {}) {
  const ctx = canvas.getContext('2d');
  const scene = new THREE.Scene(); lights(scene);
  const group = new THREE.Group(); scene.add(group);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  const view = { canvas, ctx, scene, group, camera, visible: false, px: 0, py: 0, sx: 0, sy: 0, spin: 0, half: 1.55, ...options };
  view.parts = build(group, view) || {};
  views.push(view);
  return view;
}
function paint(view, time) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(view.canvas.clientWidth * ratio), height = Math.round(view.canvas.clientHeight * ratio);
  if (!width || !height) return;
  if (view.canvas.width !== width || view.canvas.height !== height) { view.canvas.width = width; view.canvas.height = height; }
  view.sx += (view.px - view.sx) * 0.12; view.sy += (view.py - view.sy) * 0.12;
  view.spin *= 0.93;
  view.tick?.(view, time, width / height);
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x !== width || size.y !== height) renderer.setSize(width, height, false);
  renderer.render(view.scene, view.camera);
  view.ctx.clearRect(0, 0, width, height);
  view.ctx.drawImage(renderer.domElement, 0, 0);
}
function loop(now) {
  frame = 0;
  if (document.hidden || !views.some(view => view.visible)) return;
  if (now - last >= 1000 / 30) {
    last = now;
    views.forEach(view => { if (view.visible) paint(view, reduced.matches ? 0 : now * 0.001); });
  }
  if (!reduced.matches) frame = requestAnimationFrame(loop);
}
function wake() { if (!frame) frame = requestAnimationFrame(loop); }

function emblemTick(view, time, aspect) {
  const { camera, group, half, phase = 0 } = view;
  camera.left = -half * aspect; camera.right = half * aspect; camera.top = half; camera.bottom = -half;
  camera.position.set(2.4, 1.7, 6); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
  group.rotation.y = -0.3 + Math.sin(time * 0.9 + phase) * 0.26 + view.sx * 0.9 + view.spin;
  group.rotation.x = view.sy * 0.5;
  group.position.y = Math.sin(time * 1.5 + phase) * 0.07;
  if (view.parts.craft) view.parts.craft.rotation.x = 1.15 + Math.sin(time * 1.8) * 0.16;
  if (view.parts.cursor) view.parts.cursor.position.y = -0.5 + Math.abs(Math.sin(time * 2.2)) * 0.12;
}
const builders = { discord, telegram, whatsapp, website };
function setupEmblems() {
  document.querySelectorAll('canvas[data-emblem]').forEach((canvas, index) => {
    const view = addView(canvas, builders[canvas.dataset.emblem], { tick: emblemTick, phase: index * 1.3, half: canvas.dataset.emblem === 'website' ? 1.45 : 1.6 });
    const host = canvas.closest('.service-card') || canvas;
    host.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return;
      const bounds = host.getBoundingClientRect();
      view.px = (event.clientX - bounds.left) / bounds.width - 0.5;
      view.py = (event.clientY - bounds.top) / bounds.height - 0.5;
    });
    host.addEventListener('pointerenter', () => { if (!reduced.matches) view.spin = Math.PI * 2; });
    host.addEventListener('pointerleave', () => { view.px = 0; view.py = 0; });
  });
}

// ---- Process: the desk robot walks the five real steps ----
function setupProcess() {
  const canvas = document.getElementById('processStage');
  const tabs = [...document.querySelectorAll('.process-tab')];
  if (!canvas || !tabs.length) return;
  const spacing = 2.1, x = index => (index - 2) * spacing;
  let active = 0, from = x(0), started = -10, position = x(0);
  const view = addView(canvas, group => {
    const { box, ball, cylinder, mesh, limb } = kit;
    box(group, [spacing * 4 + 2.6, 0.18, 3], '#dfdfc8', [0, -0.09, -0.15], 0.2);
    box(group, [spacing * 4 + 1.9, 0.04, 2.3], '#b5ce96', [0, 0.01, -0.15], 0.16);
    for (let i = 0; i < 4; i++) for (let dash = 0; dash < 3; dash++) box(group, [0.2, 0.03, 0.07], CREAM, [x(i) + 0.75 + dash * 0.3, 0.04, 0.45], 0.02);
    blob(group, spacing * 4 + 5, 5.4, -0.2);
    const pads = tabs.map((_, i) => {
      const material = new THREE.MeshStandardMaterial({ color: CREAM, roughness: 0.7, emissive: GREEN, emissiveIntensity: 0 });
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.12, 40), material);
      pad.position.set(x(i), 0.07, 0.45); group.add(pad);
      return pad;
    });
    const props = tabs.map((_, i) => { const prop = new THREE.Group(); prop.position.set(x(i), 0.05, -0.75); group.add(prop); return prop; });
    // 1 Brief: a chat bubble. 2 Build: blocks. 3 Test: a lens. 4 Go-live: a rocket. 5 Maintenance: a gear.
    ball(props[0], [0.5, 0.4, 0.2], CREAM, [0, 0.75, 0]);
    mesh(props[0], new THREE.ConeGeometry(0.14, 0.3, 12), CREAM, [-0.26, 0.36, 0]).rotation.z = 2.5;
    for (let d = -1; d <= 1; d++) ball(props[0], [0.055, 0.055, 0.04], NAVY, [d * 0.19, 0.75, 0.19]);
    box(props[1], [0.46, 0.4, 0.46], NAVY, [-0.25, 0.2, 0], 0.07);
    box(props[1], [0.46, 0.4, 0.46], GREEN, [0.25, 0.2, 0], 0.07);
    box(props[1], [0.46, 0.4, 0.46], CREAM, [0, 0.61, 0], 0.07).rotation.y = 0.3;
    mesh(props[2], new THREE.TorusGeometry(0.34, 0.07, 10, 32), NAVY, [0.06, 0.8, 0]);
    cylinder(props[2], 0.3, 0.3, 0.03, '#d7efd0', [0.06, 0.8, 0]).rotation.x = Math.PI / 2;
    limb(props[2], [-0.2, 0.55, 0], [-0.42, 0.22, 0], 0.06, WOOD);
    cylinder(props[3], 0.2, 0.2, 0.62, CREAM, [0, 0.62, 0]);
    mesh(props[3], new THREE.ConeGeometry(0.2, 0.34, 24), GREEN, [0, 1.1, 0]);
    for (let f = 0; f < 3; f++) {
      const a = f * Math.PI * 2 / 3;
      box(props[3], [0.08, 0.3, 0.24], NAVY, [Math.sin(a) * 0.24, 0.36, Math.cos(a) * 0.24], 0.03).rotation.y = a;
    }
    ball(props[3], [0.08, 0.08, 0.05], NAVY, [0, 0.74, 0.19]);
    const gear = new THREE.Group(); gear.position.y = 0.7; props[4].add(gear);
    mesh(gear, new THREE.TorusGeometry(0.3, 0.11, 10, 32), NAVY, [0, 0, 0]);
    for (let tooth = 0; tooth < 8; tooth++) {
      const a = tooth * Math.PI / 4;
      box(gear, [0.15, 0.17, 0.2], NAVY, [Math.cos(a) * 0.45, Math.sin(a) * 0.45, 0], 0.03).rotation.z = a + Math.PI / 2;
    }
    const walker = robot(group);
    walker.bot.position.set(x(0), 0.13, 0.45);
    return { pads, props, gear, walker };
  }, {
    tick(view, time, aspect) {
      const { pads, props, gear, walker } = view.parts;
      const now = performance.now() / 1000;
      const travel = reduced.matches ? 1 : clamp((now - started) / 0.75, 0, 1);
      position = from + (x(active) - from) * ease(travel);
      const hops = Math.max(1, Math.round(Math.abs(x(active) - from) / spacing));
      walker.bot.position.x = position;
      walker.bot.position.y = 0.13 + (travel < 1 ? Math.abs(Math.sin(travel * Math.PI * hops)) * 0.5 : Math.abs(Math.sin(time * 2)) * 0.04);
      walker.bot.rotation.y = travel < 1 ? Math.sign(x(active) - from) * 1.1 : walker.bot.rotation.y * 0.8;
      walker.head.rotation.z = Math.sin(time * 1.3) * 0.06;
      walker.arms.forEach((arm, i) => { arm.rotation.x = travel < 1 ? Math.sin(travel * Math.PI * hops * 2 + i * Math.PI) * 0.9 : 0; });
      walker.arms[1].rotation.z = travel === 1 ? 2.2 + Math.sin(time * 6) * 0.3 * Math.max(0, 1 - (now - started - 0.75) / 1.6) : 0;
      if (now - started > 2.4) walker.arms[1].rotation.z = 0;
      pads.forEach((pad, i) => { pad.material.emissiveIntensity += ((i === active ? 0.55 : 0) - pad.material.emissiveIntensity) * 0.2; });
      props.forEach((prop, i) => {
        const lift = i === active ? 0.16 + Math.sin(time * 2.2) * 0.06 : 0;
        prop.position.y += (0.05 + lift - prop.position.y) * 0.15;
        prop.rotation.y = i === active ? Math.sin(time * 1.1) * 0.5 : prop.rotation.y * 0.9;
      });
      gear.rotation.z = time * (active === 4 ? 1.4 : 0.3);
      // Phones follow the robot; wider screens show the whole track.
      const halfWidth = compact.matches ? 3.3 : spacing * 2 + 2.2;
      const half = Math.max(1.75, halfWidth / aspect);
      const focus = compact.matches ? position : 0;
      const { camera } = view;
      camera.left = -half * aspect; camera.right = half * aspect; camera.top = half; camera.bottom = -half;
      camera.position.set(focus + 3.2 + view.sx * 1.2, 4.4, 8); camera.lookAt(focus, 0.75, 0); camera.updateProjectionMatrix();
    },
  });
  function go(index) {
    if (index === active) return;
    from = position; active = index; started = performance.now() / 1000;
    if (reduced.matches) paint(view, 0);
  }
  tabs.forEach((tab, index) => tab.addEventListener('click', () => go(index)));
  // Pick the stop whose pad or prop is drawn nearest to the click.
  canvas.addEventListener('click', event => {
    const bounds = canvas.getBoundingClientRect();
    const point = new THREE.Vector3();
    let nearest = active, best = Infinity;
    tabs.forEach((_, index) => {
      for (const [y, z] of [[0.1, 0.45], [0.7, -0.75]]) {
        point.set(x(index), y, z).project(view.camera);
        const distance = Math.hypot((point.x + 1) / 2 * bounds.width + bounds.left - event.clientX, (1 - point.y) / 2 * bounds.height + bounds.top - event.clientY);
        if (distance < best) { best = distance; nearest = index; }
      }
    });
    tabs[nearest].click();
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const bounds = canvas.getBoundingClientRect();
    view.px = (event.clientX - bounds.left) / bounds.width - 0.5;
  });
  canvas.addEventListener('pointerleave', () => { view.px = 0; });
}

// ---- Contact: the message leaves as a paper plane when the form opens WhatsApp ----
function setupContact() {
  const canvas = document.getElementById('contactPlane');
  if (!canvas) return;
  let sent = -10;
  const view = addView(canvas, group => {
    const craft = new THREE.Group(); group.add(craft); plane(craft);
    const shadow = blob(group, 2.6, 1.6, -1.25);
    return { craft, shadow };
  }, {
    tick(view, time, aspect) {
      const { camera, group, parts } = view, half = 1.7;
      camera.left = -half * aspect; camera.right = half * aspect; camera.top = half; camera.bottom = -half;
      camera.position.set(2.2, 4.2, 6); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
      const flight = clamp((performance.now() / 1000 - sent) / 1.5, 0, 1);
      const away = flight < 1 ? Math.sin(flight * Math.PI) : 0;
      parts.craft.position.set(away * 5.5, Math.sin(time * 1.4) * 0.14 + away * 1.6, 0);
      parts.craft.rotation.x = Math.sin(time * 1.1) * 0.25 + flight * Math.PI * 2;
      group.rotation.y = -0.5 + view.sx * 1.1 + Math.sin(time * 0.7) * 0.18;
      group.rotation.z = view.sy * -0.4;
      parts.shadow.material.opacity = 1 - away;
    },
  });
  document.getElementById('inquiryForm')?.addEventListener('submit', () => { sent = performance.now() / 1000; });
  const host = canvas.closest('.contact-intro') || canvas;
  host.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const bounds = host.getBoundingClientRect();
    view.px = (event.clientX - bounds.left) / bounds.width - 0.5;
    view.py = (event.clientY - bounds.top) / bounds.height - 0.5;
  });
  host.addEventListener('pointerleave', () => { view.px = 0; view.py = 0; });
}

function start() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;
  kit = createToyKit();
  setupEmblems(); setupProcess(); setupContact();
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      const view = views.find(item => item.canvas === entry.target);
      view.visible = entry.isIntersecting;
      if (view.visible && reduced.matches) paint(view, 0);
    });
    wake();
  }, { rootMargin: '80px' });
  const resize = new ResizeObserver(entries => {
    if (!reduced.matches) return;
    entries.forEach(entry => { const view = views.find(item => item.canvas === entry.target); if (view?.visible) paint(view, 0); });
  });
  views.forEach(view => { observer.observe(view.canvas); resize.observe(view.canvas); });
  document.addEventListener('visibilitychange', wake);
  reduced.addEventListener('change', () => { views.forEach(view => { if (view.visible) paint(view, 0); }); wake(); });
  renderer.domElement.addEventListener('webglcontextlost', () => {
    cancelAnimationFrame(frame); observer.disconnect();
    views.forEach(view => { view.visible = false; });
    document.documentElement.classList.remove('toys-ready');
  });
  document.documentElement.classList.add('toys-ready');
}

try { start(); }
catch { renderer?.dispose(); document.documentElement.classList.remove('toys-ready'); }
