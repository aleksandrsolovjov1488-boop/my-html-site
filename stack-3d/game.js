(function () {
  'use strict';

  // ---------- DOM ----------
  const canvas = document.getElementById('scene');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('besthud');
  const menuEl = document.getElementById('menu');
  const overEl = document.getElementById('over');
  const finalScoreEl = document.getElementById('final-score');
  const finalBestEl = document.getElementById('final-best');
  const recordEl = document.getElementById('record');
  const comboEl = document.getElementById('combo');

  if (typeof THREE === 'undefined') {
    menuEl.querySelector('.sub').textContent = 'Не удалось загрузить 3D-движок. Проверь интернет и обнови страницу.';
    return;
  }

  // ---------- helpers ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------- audio ----------
  let actx = null;
  function ensureAudio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) actx = new AC();
    }
    if (actx && actx.state === 'suspended') actx.resume();
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!actx) return;
    const t0 = actx.currentTime + (delay || 0);
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(vol || 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(actx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const sPlace = () => { tone(160, 0.1, 'triangle', 0.22, 75); };
  const sCut = () => { tone(95, 0.14, 'sawtooth', 0.1, 50); };
  function sPerfect(combo) {
    const f = 523.25 * Math.pow(2, PENTA[Math.min(combo, PENTA.length - 1)] / 12);
    tone(f, 0.35, 'sine', 0.24);
    tone(f * 2, 0.3, 'sine', 0.07, null, 0.03);
  }
  const sOver = () => { tone(220, 0.7, 'sawtooth', 0.18, 55); tone(110, 0.9, 'triangle', 0.2, 40, 0.12); };
  const sBounce = () => { tone(80, 0.08, 'triangle', 0.07, 45); };
  function buzz(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* no haptics */ }
  }

  // ---------- constants ----------
  const BLOCK_H = 2.4;
  const START_SIZE = 10;
  const MOVE_RANGE = 13.5;
  const BASE_SPEED = 7;
  const MAX_SPEED = 14;

  // ---------- three.js setup ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101426);
  scene.fog = new THREE.Fog(0x101426, 70, 190);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x2b2f45, 0.85);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 0.75);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -40;
  sun.shadow.camera.right = 40;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 180;
  scene.add(sun);
  scene.add(sun.target);

  const BOX = new THREE.BoxGeometry(1, 1, 1);

  const FACE_LIGHT = [0.46, 0.46, 0.64, 0.2, 0.55, 0.55];
  function makeBlockMesh(w, d, hue) {
    const mats = [];
    const c = new THREE.Color();
    for (let i = 0; i < 6; i++) {
      c.setHSL(hue, 0.6, FACE_LIGHT[i]);
      mats.push(new THREE.MeshLambertMaterial({ color: c.clone() }));
    }
    const mesh = new THREE.Mesh(BOX, mats);
    mesh.scale.set(w, BLOCK_H, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.mats = mats;
    return mesh;
  }
  function setOpacity(mesh, o) {
    const mats = mesh.userData.mats || (Array.isArray(mesh.material) ? mesh.material : [mesh.material]);
    for (const m of mats) {
      m.transparent = true;
      m.opacity = o;
    }
  }

  // ambient floating cubes
  const ambient = [];
  (function makeAmbient() {
    for (let i = 0; i < 42; i++) {
      const m = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: rand(0.05, 0.16), depthWrite: false
      }));
      let x = rand(-55, 55), z = rand(-55, 55);
      if (Math.abs(x) < 16) x += Math.sign(x || 1) * 18;
      if (Math.abs(z) < 16) z += Math.sign(z || 1) * 18;
      m.position.set(x, rand(-20, 60), z);
      m.scale.setScalar(rand(0.35, 1.2));
      m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      m.userData.sp = rand(0.4, 1.4);
      scene.add(m);
      ambient.push(m);
    }
  })();

  // ---------- state ----------
  let state = 'menu';           // menu | playing | over
  let stack = [];               // { mesh, x, z, w, d, hue, y, landT }
  let moving = null;            // { mesh, x, z, y, w, d, hue, axis, dir }
  let chunks = [];              // physics debris
  let rings = [];
  let sparks = [];
  let placed = 0;
  let score = 0;
  let combo = 0;
  let speed = BASE_SPEED;
  let hue0 = Math.random();
  let pulseT = 10;
  let pulseAmp = 0;
  let shake = 0;
  let camY = BLOCK_H;
  let camTargetY = BLOCK_H * 6;
  let overT = 0;
  let newRecord = false;
  let best = parseInt(localStorage.getItem('stack3d.best') || '0', 10) || 0;

  const blockHue = (i) => (hue0 + i * 0.028) % 1;

  function updateBestHud() {
    bestEl.textContent = best > 0 ? 'РЕКОРД ' + best : '';
  }
  updateBestHud();

  // ---------- stack ----------
  function addStackBlock(x, z, w, d, hue, y) {
    const mesh = makeBlockMesh(w, d, hue);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    const b = { mesh, x, z, w, d, hue, y, landT: 10 };
    stack.push(b);
    return b;
  }

  function spawnMoving() {
    const top = stack[stack.length - 1];
    const axis = stack.length % 2 === 1 ? 'x' : 'z';
    const dir = Math.random() < 0.5 ? 1 : -1;
    const y = stack.length * BLOCK_H + BLOCK_H / 2;
    const x = axis === 'x' ? top.x - dir * MOVE_RANGE : top.x;
    const z = axis === 'z' ? top.z - dir * MOVE_RANGE : top.z;
    const hue = blockHue(stack.length);
    const mesh = makeBlockMesh(top.w, top.d, hue);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    moving = { mesh, x, z, y, w: top.w, d: top.d, hue, axis, dir };
    speed = Math.min(BASE_SPEED + placed * 0.12, MAX_SPEED);
  }

  function updateMoving(dt) {
    const top = stack[stack.length - 1];
    const alongX = moving.axis === 'x';
    const topC = alongX ? top.x : top.z;
    let c = (alongX ? moving.x : moving.z) + moving.dir * speed * dt;
    if (c > topC + MOVE_RANGE) { c = topC + MOVE_RANGE; moving.dir = -1; }
    if (c < topC - MOVE_RANGE) { c = topC - MOVE_RANGE; moving.dir = 1; }
    if (alongX) moving.x = c; else moving.z = c;
    moving.mesh.position.set(moving.x, moving.y, moving.z);
  }

  // ---------- physics debris ----------
  function addChunk(mesh, vel, av, opts) {
    chunks.push(Object.assign({ mesh, vel, av, life: 2.6, bounces: 0 }, opts || {}));
  }

  function spawnCutChunk(cx, y, cz, w, d, hue, axis, sign) {
    const mesh = makeBlockMesh(w, d, hue);
    mesh.position.set(cx, y, cz);
    scene.add(mesh);
    const alongX = axis === 'x';
    const vel = new THREE.Vector3(
      alongX ? sign * rand(2, 4.5) : rand(-1, 1),
      rand(0.5, 2.5),
      alongX ? rand(-1, 1) : sign * rand(2, 4.5)
    );
    const av = new THREE.Vector3(
      alongX ? rand(-1.5, 1.5) : sign * rand(3, 6.5),
      rand(-2, 2),
      alongX ? -sign * rand(3, 6.5) : rand(-1.5, 1.5)
    );
    addChunk(mesh, vel, av, { life: 2.8, bounces: 0, ground: true });
  }

  function updateChunks(dt) {
    for (let i = chunks.length - 1; i >= 0; i--) {
      const c = chunks[i];
      c.vel.y -= 55 * dt;
      c.mesh.position.x += c.vel.x * dt;
      c.mesh.position.y += c.vel.y * dt;
      c.mesh.position.z += c.vel.z * dt;
      c.mesh.rotation.x += c.av.x * dt;
      c.mesh.rotation.y += c.av.y * dt;
      c.mesh.rotation.z += c.av.z * dt;
      if (c.ground && c.bounces < 2 && c.mesh.position.y < BLOCK_H / 2 && c.vel.y < 0) {
        c.mesh.position.y = BLOCK_H / 2;
        c.vel.y *= -0.42;
        c.vel.x *= 0.75;
        c.vel.z *= 0.75;
        c.av.multiplyScalar(0.55);
        c.bounces++;
        if (Math.abs(c.vel.y) > 4) sBounce();
      }
      c.life -= dt;
      if (c.fade && c.life < 0.8) setOpacity(c.mesh, Math.max(0, c.life / 0.8));
      if (c.life <= 0 || c.mesh.position.y < -90) {
        scene.remove(c.mesh);
        chunks.splice(i, 1);
      }
    }
  }

  // ---------- effects ----------
  function spawnRing(x, y, z, w, d) {
    const m = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
    m.position.set(x, y, z);
    m.scale.set(w, 0.35, d);
    scene.add(m);
    rings.push({ mesh: m, t: 0, w, d });
  }
  function updateRings(dt) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.t += dt;
      const s = 1 + r.t * 2.4;
      r.mesh.scale.set(r.w * s, 0.35, r.d * s);
      r.mesh.material.opacity = 0.9 * (1 - r.t / 0.5);
      if (r.t >= 0.5) {
        scene.remove(r.mesh);
        r.mesh.material.dispose();
        rings.splice(i, 1);
      }
    }
  }

  function burstSparks(x, y, z, w, d, hue) {
    for (let i = 0; i < 14; i++) {
      const col = new THREE.Color().setHSL(hue, 0.75, 0.78);
      const m = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: col, transparent: true }));
      m.position.set(x + rand(-w / 2, w / 2), y + rand(-0.6, 0.6), z + rand(-d / 2, d / 2));
      m.scale.setScalar(rand(0.18, 0.48));
      m.rotation.set(rand(0, 3), rand(0, 3), 0);
      scene.add(m);
      sparks.push({
        mesh: m,
        vel: new THREE.Vector3(rand(-8, 8), rand(3, 12), rand(-8, 8)),
        av: rand(-9, 9),
        life: rand(0.5, 0.9),
        max: 0.9
      });
    }
  }
  function updateSparks(dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.vel.y -= 28 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.y += s.av * dt;
      s.life -= dt;
      s.mesh.material.opacity = Math.max(0, s.life / s.max);
      if (s.life <= 0) {
        scene.remove(s.mesh);
        s.mesh.material.dispose();
        sparks.splice(i, 1);
      }
    }
  }

  function updateAmbient(dt) {
    for (const m of ambient) {
      m.position.y += m.userData.sp * dt;
      m.rotation.y += dt * 0.25 * m.userData.sp;
      if (m.position.y > camY + 50) m.position.y = camY - 50;
    }
  }

  function updateBlockScales(dt) {
    pulseT += dt;
    for (let i = 0; i < stack.length; i++) {
      const b = stack[i];
      b.landT += dt;
      const depth = stack.length - 1 - i;
      const wave = pulseAmp * Math.exp(-depth * 0.35) * Math.exp(-pulseT * 2.4) * Math.sin(pulseT * 18 - depth * 0.6);
      const land = b.landT < 0.5 ? 0.16 * Math.exp(-b.landT * 7) * Math.sin(b.landT * 30) : 0;
      const sy = 1 + wave - land;
      const sxz = 1 - (wave - land) * 0.5;
      b.mesh.scale.set(b.w * sxz, BLOCK_H * sy, b.d * sxz);
    }
  }

  function showCombo(n) {
    comboEl.textContent = n > 1 ? 'ИДЕАЛЬНО ×' + n : 'ИДЕАЛЬНО!';
    comboEl.classList.remove('show');
    void comboEl.offsetWidth;
    comboEl.classList.add('show');
  }

  // ---------- core ----------
  function place() {
    if (!moving) return;
    const top = stack[stack.length - 1];
    const axis = moving.axis;
    const alongX = axis === 'x';
    const delta = alongX ? moving.x - top.x : moving.z - top.z;
    const size = alongX ? top.w : top.d;
    const overlap = size - Math.abs(delta);
    const eps = Math.max(0.3, 0.7 - placed * 0.01);

    if (overlap <= 0.001) {
      const vel = new THREE.Vector3(
        alongX ? moving.dir * speed * 0.6 : rand(-2, 2),
        rand(1, 3),
        alongX ? rand(-2, 2) : moving.dir * speed * 0.6
      );
      const av = new THREE.Vector3(rand(-5, 5), rand(-4, 4), rand(-5, 5));
      addChunk(moving.mesh, vel, av, { life: 3, fade: true, ground: true });
      moving = null;
      gameOver();
      return;
    }

    const perfect = Math.abs(delta) <= eps;
    let nx = moving.x, nz = moving.z, nw = moving.w, nd = moving.d;

    if (perfect) {
      if (alongX) nx = top.x; else nz = top.z;
      combo++;
      if (combo >= 2) {
        nw = Math.min(nw + 0.4, START_SIZE);
        nd = Math.min(nd + 0.4, START_SIZE);
      }
      spawnRing(nx, moving.y, nz, nw, nd);
      burstSparks(nx, moving.y, nz, nw, nd, moving.hue);
      sPerfect(combo);
      buzz(25);
      pulseT = 0;
      pulseAmp = 0.12;
      shake = Math.max(shake, 0.4);
      score += Math.max(2, combo);
      showCombo(combo);
    } else {
      combo = 0;
      const sign = Math.sign(delta);
      const cutW = Math.abs(delta);
      const newSize = overlap;
      const center = alongX ? (moving.x + top.x) / 2 : (moving.z + top.z) / 2;
      const cutCenter = center + sign * (newSize + cutW) / 2;
      if (alongX) { nx = center; nw = newSize; } else { nz = center; nd = newSize; }
      const chW = alongX ? cutW : moving.w;
      const chD = alongX ? moving.d : cutW;
      const cx = alongX ? cutCenter : moving.x;
      const cz = alongX ? moving.z : cutCenter;
      spawnCutChunk(cx, moving.y, cz, chW, chD, moving.hue, axis, sign);
      sPlace();
      sCut();
      buzz(12);
      pulseT = 0;
      pulseAmp = 0.05;
      shake = Math.max(shake, 0.18);
      score += 1;
    }

    moving.mesh.scale.set(nw, BLOCK_H, nd);
    moving.mesh.position.set(nx, moving.y, nz);
    stack.push({ mesh: moving.mesh, x: nx, z: nz, w: nw, d: nd, hue: moving.hue, y: moving.y, landT: 0 });
    moving = null;
    placed++;
    scoreEl.textContent = score;
    if (score > best) {
      best = score;
      newRecord = true;
      localStorage.setItem('stack3d.best', String(best));
      updateBestHud();
    }
    spawnMoving();
  }

  function gameOver() {
    state = 'over';
    overT = 0;
    sOver();
    buzz([60, 50, 120]);
    pulseAmp = 0;
    for (const b of stack) {
      const vel = new THREE.Vector3(rand(-9, 9), rand(4, 15), rand(-9, 9));
      const av = new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6));
      addChunk(b.mesh, vel, av, { life: 7, fade: false, ground: false, bounces: 3 });
    }
    stack = [];
    finalScoreEl.textContent = score;
    finalBestEl.textContent = 'РЕКОРД ' + best;
    recordEl.style.display = newRecord ? 'inline-block' : 'none';
    newRecord = false;
  }

  function startGame() {
    for (const b of stack) scene.remove(b.mesh);
    stack = [];
    for (const c of chunks) scene.remove(c.mesh);
    chunks = [];
    for (const r of rings) scene.remove(r.mesh);
    rings = [];
    for (const s of sparks) scene.remove(s.mesh);
    sparks = [];
    if (moving) {
      scene.remove(moving.mesh);
      moving = null;
    }
    placed = 0;
    score = 0;
    combo = 0;
    speed = BASE_SPEED;
    hue0 = Math.random();
    pulseT = 10;
    pulseAmp = 0;
    shake = 0;
    newRecord = false;
    camY = BLOCK_H;
    camTargetY = BLOCK_H;
    addStackBlock(0, 0, START_SIZE, START_SIZE, blockHue(0), BLOCK_H / 2);
    scoreEl.textContent = '0';
    updateBestHud();
    menuEl.classList.add('hidden');
    overEl.classList.add('hidden');
    state = 'playing';
    spawnMoving();
  }

  // menu backdrop tower
  (function buildMenuTower() {
    for (let i = 0; i < 6; i++) {
      addStackBlock(0, 0, START_SIZE, START_SIZE, blockHue(i), i * BLOCK_H + BLOCK_H / 2);
    }
    camTargetY = 5 * BLOCK_H + BLOCK_H / 2;
  })();

  // ---------- input ----------
  let lastTap = 0;
  function onTap(e) {
    if (e && e.preventDefault) e.preventDefault();
    ensureAudio();
    const now = performance.now();
    if (now - lastTap < 130) return;
    lastTap = now;
    if (state === 'menu') startGame();
    else if (state === 'playing') place();
    else if (state === 'over' && overT > 1.2) startGame();
  }
  window.addEventListener('pointerdown', onTap, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'Enter') onTap();
  });
  document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- resize ----------
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    const aspect = w / h;
    const H = Math.max(16, 10.5 / aspect);
    camera.left = -H * aspect;
    camera.right = H * aspect;
    camera.top = H;
    camera.bottom = -H;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();

  // ---------- main loop ----------
  const clock = new THREE.Clock();
  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);

    if (state === 'playing' && moving) updateMoving(dt);
    updateChunks(dt);
    updateRings(dt);
    updateSparks(dt);
    updateAmbient(dt);
    if (stack.length) updateBlockScales(dt);

    const bgH = (hue0 + stack.length * 0.028 + 0.53) % 1;
    scene.background.setHSL(bgH, 0.5, 0.09);
    scene.fog.color.copy(scene.background);

    if (stack.length) camTargetY = stack[stack.length - 1].y;
    camY += (camTargetY - camY) * (1 - Math.exp(-3.5 * dt));
    shake *= Math.exp(-7 * dt);
    const shx = (Math.random() - 0.5) * shake;
    const shy = (Math.random() - 0.5) * shake;
    camera.position.set(30 + shx, camY + 30 + shy, 30);
    camera.lookAt(shx, camY + shy, 0);

    sun.position.set(25, camY + 55, 18);
    sun.target.position.set(0, camY, 0);
    sun.target.updateMatrixWorld();

    renderer.render(scene, camera);

    if (state === 'over') {
      overT += dt;
      if (overT > 0.9 && overEl.classList.contains('hidden')) {
        overEl.classList.remove('hidden');
      }
    }
  }
  loop();
})();
