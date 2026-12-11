// ================= input =================
const GAME_KEYS = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
window.addEventListener('keydown', (ev) => {
  if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
  if (captureRebind(ev)) return;

  if (!$('#title').hidden) { if (ev.code === 'Escape' && started) resume(); return; }
  if (!$('#death').hidden) return;
  if (Panel.kind) {
    const a = keyAction(ev.code);
    if (ev.code === 'Escape' || ((a === 'bag' || a === 'talents') && Panel.kind === 'bag')) { ev.preventDefault(); closePanel(); }
    return;
  }
  if (GAME_KEYS.has(ev.code) || ev.code === KB.roll || ev.code === KB.lock || ev.code === KB.board) ev.preventDefault();
  if (ev.code === 'Backquote' || ev.code === 'F3') { ev.preventDefault(); perf.on = !perf.on; $('#perf').hidden = !perf.on; return; }
  if (ev.code === 'AltLeft' || ev.code === 'AltRight') { ev.preventDefault(); document.body.classList.add('alt'); }
  if (ev.repeat) return;
  keys[ev.code] = true;
  if (ev.code === 'Escape') { showTitle(); return; }
  switch (keyAction(ev.code)) { // actions follow the player's key bindings (Settings, Controls)
    case 'roll': tryDodge(); break;
    case 'use': interact(); break;
    case 'potion': usePotion(false); break;
    case 'gpotion': usePotion(true); break;
    case 'scroll': useScroll(); break;
    case 'bag': openPanel('bag'); break;
    case 'talents': openPanel('bag', 'talents'); break;
    case 'lock': cycleLock(); break;
    case 'unlock': releaseLock(); break;
    case 'skill1': useSkill(0); break;
    case 'skill2': useSkill(1); break;
    case 'skill3': useSkill(2); break;
  }
});
window.addEventListener('keyup', (ev) => { keys[ev.code] = false; if (ev.code === 'AltLeft' || ev.code === 'AltRight') document.body.classList.remove('alt'); });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; touchAtk = false; document.body.classList.remove('alt'); });
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'touch') { setTouchMode(true); if (SET.cam !== 'top') { lookTouch = ev.pointerId; lookX = ev.clientX; lookY = ev.clientY; } return; }
  if (isPaused()) return;
  // third and first person: the first click captures the mouse for looking around (optional; works without it)
  if (SET.cam !== 'top' && document.pointerLockElement !== canvas && canvas.requestPointerLock) { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) { /* not available */ } }
  if (ev.button === 0) mouseDown = true;
  if (ev.button === 1) { ev.preventDefault(); if (lockT) releaseLock(); else cycleLock(); }
  if (ev.button === 2) tryDodge();
});
let lookTouch = null, lookX = 0, lookY = 0;
canvas.addEventListener('pointermove', (ev) => { if (ev.pointerId === lookTouch && !isPaused()) { lookBy((ev.clientX - lookX) * 1.6, (ev.clientY - lookY) * 1.6); lookX = ev.clientX; lookY = ev.clientY; } });
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (ev) => { if (ev.pointerId === lookTouch) lookTouch = null; });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) mouseDown = false; });
window.addEventListener('pointerup', (ev) => { if (ev.pointerType !== 'touch' && ev.button === 0) mouseDown = false; });
window.addEventListener('pointermove', (ev) => {
  if (ev.pointerType === 'touch') return;
  mouse.set((ev.clientX / window.innerWidth) * 2 - 1, -(ev.clientY / window.innerHeight) * 2 + 1);
  if (SET.cam !== 'top' && !isPaused() && started) lookBy(ev.movementX || 0, ev.movementY || 0);
});
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
// Pinch with two fingers on the game world to zoom the camera in or out (remembered). Fingers on the stick or the
// buttons do not count: those are their own elements, not the game world.
const ZOOM_MIN = 0.6, ZOOM_MAX = 1.6, pinch = new Map(); let pinchD = 0, pinchZ = 1;
const pinchDist = () => { const [a, b] = [...pinch.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener('pointerdown', (ev) => { if (ev.pointerType !== 'touch') return; pinch.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); if (pinch.size === 2) { pinchD = pinchDist(); pinchZ = SET.zoom || 1; } });
canvas.addEventListener('pointermove', (ev) => {
  const q = pinch.get(ev.pointerId); if (!q) return; q.x = ev.clientX; q.y = ev.clientY;
  if (pinch.size === 2 && pinchD > 20 && SET.cam === 'top') SET.zoom = clamp(pinchZ * pinchD / Math.max(20, pinchDist()), ZOOM_MIN, ZOOM_MAX); // fingers apart: closer
});
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (ev) => { if (pinch.delete(ev.pointerId) && pinch.size < 2 && pinchD) { pinchD = 0; saveSettings(); } });
canvas.addEventListener('wheel', (ev) => { if (SET.cam !== 'top' || isPaused()) return; ev.preventDefault(); SET.zoom = clamp((SET.zoom || 1) * Math.exp(ev.deltaY * 0.0012), ZOOM_MIN, ZOOM_MAX); saveSettings(); }, { passive: false });
// iPhone Safari ignores user-scalable=no: stop pinch zoom, which would leave the whole game zoomed in.
for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (ev) => ev.preventDefault());
function setTouchMode(on) {
  if (touchMode === on) return;
  touchMode = on; document.body.classList.toggle("touch", on);
  $('#touch').hidden = !on || !started;
  $('#actionBar').hidden = on;
  nearI = undefined;
}
(function stickSetup() {
  const el = $('#stick'), knob = $('#knob');
  let id = null, cx = 0, cy = 0, rad = 46; // rad: how far the knob travels, kept in step with the stick's size on screen
  const set = (x, y) => {
    let dx = x - cx, dy = y - cy; const l = Math.hypot(dx, dy), m = rad;
    if (l > m) { dx *= m / l; dy *= m / l; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    stick.x = dx / m; stick.y = dy / m;
  };
  el.addEventListener('pointerdown', (ev) => { id = ev.pointerId; el.setPointerCapture(id); const r = el.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; rad = r.width * 0.36; set(ev.clientX, ev.clientY); });
  el.addEventListener('pointermove', (ev) => { if (ev.pointerId === id) set(ev.clientX, ev.clientY); });
  const end = (ev) => { if (ev.pointerId !== id) return; id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  const atk = $('#tAtk');
  atk.addEventListener('pointerdown', (ev) => { atk.setPointerCapture(ev.pointerId); touchAtk = true; });
  for (const t of ['pointerup', 'pointercancel']) atk.addEventListener(t, () => { touchAtk = false; });
  const tap = (sel, fn) => $(sel).addEventListener('pointerdown', (ev) => { ev.preventDefault(); fn(); });
  tap('#tDodge', tryDodge);
  tap('#tS1', () => useSkill(0)); tap('#tS2', () => useSkill(1)); tap('#tS3', () => useSkill(2)); tap('#tUse', interact); tap('#tPot', () => usePotion()); tap('#tScroll', useScroll); tap('#tBag', () => openPanel('bag'));
})();

// ================= title, menu, death =================
let started = false;
let titleSlots = false, eraseSlot = -1;
function slotLine(i) {
  const s = peekSlot(i); if (!s) return null;
  return `${s.cls ? CLASSES[s.cls].n : 'Delver'}, level ${s.level}`;
}
let titleNote = ''; // a line shown above the hero slots, e.g. why you were sent back from a server
function showTitle() {
  if (started && !titleSlots) {
    $('#menuBtns').innerHTML = '<button class="btn" type="button" id="mResume">Resume</button><button class="btn ghost" type="button" id="mSettings">Settings</button><button class="btn ghost" type="button" id="mPlayers">Players</button><button class="btn ghost" type="button" id="mSlots">Change hero</button><div id="mNameBox" class="name-box"></div>'; ONLINE.typed = ''; ONLINE.msg = ''; nameBox();
  } else {
    $('#menuBtns').innerHTML = (titleNote ? `<p class="hint t-note" role="status">${esc(titleNote)}</p>` : '') + `<div class="slots">${[0, 1, 2].map((i) => { const l = slotLine(i); return `<div class="slotrow${i === SET.slot && started ? ' cur' : ''}"><button class="btn${l ? '' : ' ghost'} slotb" type="button" id="mSlot${i}"><b>Slot ${i + 1}</b><span>${l ? esc(l) : 'Empty'}</span></button>${l ? `<button class="btn ghost sm" type="button" id="mDel${i}" aria-label="Erase slot ${i + 1}">Erase</button>` : ''}</div>`; }).join('')}</div>`
      + (started ? '<button class="btn ghost" type="button" id="mBack">Back</button>' : '') + `<button class="btn ghost" type="button" id="mSound">${muted ? 'Sound off' : 'Sound on'}</button>`;
  }
  if (document.pointerLockElement) document.exitPointerLock();
  $('#title').hidden = false; $('#confirmNew').hidden = true; mouseDown = false;
  const b = $('#mResume') || $('#mSlot' + (SET.slot || 0)); if (b) b.focus();
}
function resume() { $('#title').hidden = true; }
// back to the main menu from the server picker: the hero is saved and the save slots are shown again
function backToTitle() { save(); closePanel(); started = false; titleSlots = false; $('#hud').hidden = true; $('#touch').hidden = true; showTitle(); }
function setQuality(q) { SET.q = q; saveSettings(); applyQuality(); perf.cap = Math.min(window.devicePixelRatio || 1, Q.ratioCap); perf.ratio = Math.min(perf.ratio, perf.cap); renderer.setPixelRatio(perf.ratio); Post.setup(); warmLevel(); }
// behind the title menu the camera drifts slowly around the village
let flyA = 0.6;
function titleFly(dt) {
  flyA += dt * (calm() ? 0.02 : 0.06);
  const r = 26, cx = P.x, cz = P.z - 4;
  camera.position.set(cx + Math.sin(flyA) * r, 13 + Math.sin(flyA * 0.7) * 2, cz + Math.cos(flyA) * r);
  camera.lookAt(cx, 1.5, cz);
}
function begin() {
  started = true; snapCamera();
  $('#title').hidden = true; $('#hud').hidden = false;
  setTouchMode(true);
  $('#touch').hidden = !touchMode;
  hud(); save();
  serverPick(enterVillage); // online: the server first; the class choice and first hints wait until you are on one
}
function enterVillage() {
  if (!S.cls) openPanel('class');
  else if (S.runs === 0 && S.kills === 0) hint('move');
}
function freshHero() {
  S = newSave(); uid = 1; RUN = null; P.dead = false;
  S.equip.weapon = genItem(1, { slot: 'weapon', kind: 'sword', rarity: 0 });
  S.equip.chest = genItem(1, { slot: 'chest', rarity: 0 });
  setClassSkills(); buildActionBar();
  ST = calcStats(); rebuildHero(); loadTown();
}
$('#title').addEventListener('click', (ev) => {
  const id = ev.target.closest('button') && ev.target.closest('button').id;
  if (id === 'mResume') resume();
  else if (id === 'mPlayers') { resume(); openPanel('online'); } // who is on your server: report or block them
  else if (id === 'mSlots') { partyLeave(true); backToTitle(); } // off the server and back to the main menu
  else if (id === 'mBack') { titleSlots = false; showTitle(); }
  else if (id && id.startsWith('mSlot')) {
    const i = +id.slice(5);
    if (started && i === SET.slot) { titleSlots = false; resume(); return; }
    save(); SET.slot = i; saveSettings();
    const s = peekSlot(i);
    if (s) switchToSave(s); else freshHero();
    titleSlots = false; begin();
  } else if (id && id.startsWith('mDel')) { eraseSlot = +id.slice(4); $('#confirmNew').hidden = false; $('#confirmNew span').textContent = `Erase slot ${eraseSlot + 1}? That hero is gone for good.`; $('#btnWipe').focus(); }
  else if (id === 'btnWipe') {
    try { localStorage.removeItem(SLOT_KEYS[eraseSlot]); localStorage.removeItem(SLOT_KEYS[eraseSlot] + '.bak'); } catch (err) { /* ignore */ }
    if (eraseSlot === SET.slot) { started = false; freshHero(); $('#hud').hidden = true; $('#touch').hidden = true; }
    eraseSlot = -1; titleSlots = !started ? false : titleSlots; showTitle();
  }
  else if (id === 'btnKeep') $('#confirmNew').hidden = true;
  else if (id === 'mSound') { toggleMute(); showTitle(); }
  else if (id === 'mSettings' || id === 'mAccess' || id === 'mKeys') { resume(); openPanel('settings', { mSettings: 'game', mAccess: 'access', mKeys: 'keys' }[id]); }
  else if (id === 'mCredits') { resume(); openPanel('credits'); }
  const o = ev.target.closest('[data-opt]');
  if (o) {
    if (o.dataset.opt === 'cam') setCamMode(o.dataset.v);
    else if (o.dataset.opt === 'q') setQuality(o.dataset.v);
    else if (o.dataset.opt === 'music' || o.dataset.opt === 'shake') { SET[o.dataset.opt] = o.dataset.v === 'true'; saveSettings(); if (musBus) musBus.gain.value = SET.music === false ? 0 : 0.5; }
    showTitle();
  }
});
function toggleMute() { muted = !muted; $('#btnMute').textContent = muted ? 'Sound off' : 'Sound on'; if (!muted) { audio(); sfx('coin'); } }
$('#btnMute').addEventListener('click', toggleMute);
$('#btnMenu').addEventListener('click', showTitle);
$('#btnRevive').addEventListener('click', () => { $('#death').hidden = true; P.dead = false; returnToTown(true); });

// ================= performance readout & adaptive resolution =================
const perf = { on: false, acc: 0, cpu: 0, n: 0, slow: 0, fast: 0, ratio: Math.min(window.devicePixelRatio || 1, Q.ratioCap), cap: Math.min(window.devicePixelRatio || 1, Q.ratioCap), ms: 0, cpuMs: 0 };
renderer.setPixelRatio(perf.ratio);
function perfTick(dt, cpuMs) {
  perf.acc += dt; perf.cpu += cpuMs; perf.n++;
  if (perf.n < 60) return;
  perf.ms = (perf.acc / perf.n) * 1000; perf.cpuMs = perf.cpu / perf.n;
  perf.acc = perf.cpu = 0; perf.n = 0;
  // adaptive pixel ratio: fill rate scales with ratio squared, so trade sharpness for frames when the device struggles
  if (perf.ms > 24) { perf.slow++; perf.fast = 0; } else if (perf.ms < 17.5) { perf.fast++; perf.slow = 0; } else { perf.slow = perf.fast = 0; }
  if (perf.slow >= 2 && perf.ratio > 1) { perf.ratio = Math.max(1, perf.ratio - 0.25); renderer.setPixelRatio(perf.ratio); perf.slow = 0; }
  if (perf.slow >= 3 && perf.ratio <= 1 && SET.q !== 'low' && !perf.dropped) { perf.dropped = true; setQuality(SET.q === 'high' ? 'medium' : 'low'); toast(`Graphics lowered to ${SET.q} to keep the game smooth. Change it in the menu.`, 'var(--muted)'); perf.slow = 0; }
  if (perf.fast >= 6 && perf.ratio < perf.cap) { perf.ratio = Math.min(perf.cap, perf.ratio + 0.25); renderer.setPixelRatio(perf.ratio); perf.fast = 0; }
  if (perf.on) {
    const i = renderer.info;
    $('#perf').textContent = `${perf.ms.toFixed(1)} ms/frame · ${perf.cpuMs.toFixed(1)} ms CPU\n${i.render.calls} draw calls · ${fmt(i.render.triangles)} tris\n${i.memory.geometries} geometries · ${i.programs.length} programs\npixel ratio ${perf.ratio.toFixed(2)} · ${SET.q} · ${enemies.length} foes`;
  }
}

// ================= main loop =================
const timer = new THREE.Timer();
timer.connect(document);
let hudT = 0, saveT = 0;
let DBG = { turbo: 0 };
function simTick(dt) {
  let gdt = dt;
  if (hitStop > 0) { hitStop -= dt; gdt = dt * 0.06; }
  if (slowT > 0) { slowT -= dt; if (!calm()) gdt *= 0.3; } // the moment a boss falls
  const paused = isPaused();
  if (!paused || COOP.on) { // in a shared party floor the foes keep moving while a menu is open
    if (!paused) updPlayer(gdt);
    if (LV.type === 'dungeon') {
      flowT -= gdt;
      const ti = tidx(P.x, P.z);
      if (flowT <= 0 || ti !== flowTile) { flowT = 0.35; flowTile = ti; computeFlow(); }
      for (let i = 0; i < enemies.length; i++) { const e = enemies[i]; if (!e.dead) coopUpdEnemy(e, gdt); }
      if (!coopFollower()) { separate(); for (const e of enemies) if (!e.dead) { collide(e); unstick(e); } }
      for (let i = enemies.length - 1; i >= 0; i--) if (enemies[i].dead) enemies.splice(i, 1);
      // anything past the fog is invisible anyway: skip drawing it (and its shadow passes)
      // and only foes close to the lantern throw shadows: the six-sided shadow pass costs per caster
      const vr = SET.cam === 'top' ? 34 : SET.cam === 'third' ? 25 : 22, vx = viewX(), vz = viewZ();
      for (const e of enemies) {
        const d = Math.hypot(e.x - vx, e.z - vz), v = e.boss || d < vr;
        if (e.mesh.visible !== v) { e.mesh.visible = v; if (e.bar) e.bar.visible = v; if (e.auraRing) e.auraRing.visible = v; }
        const cs = d < 10 || e.boss;
        if (e.cs !== cs) { e.cs = cs; for (const c of e.mesh.children) if (c.userData.cs) c.castShadow = cs; }
      }
      updTeles(gdt); updDrops(gdt); updTraps(gdt); updAmbush(gdt);
      revealT -= dt; if (revealT <= 0) { revealT = 0.2; reveal(); }
    }
    updProjs(gdt);
    updCorpses(gdt); updPet(gdt); updFxLife(gdt); updArena(gdt);
    if (LV.type === 'town') { updVillagers(gdt); updTimeOfDay(gdt); }
    updGuide(dt); // the arrows to the Delve, for a hero who has never been down
    updWeather(dt);
    S.time = (S.time || 0) + dt;
    updInteract();
    saveT += dt; if (saveT > 20) { saveT = 0; save(); }
  }
}
let lastFrameTs = 0;
function frame(ts) {
  if (SET.battery && ts - lastFrameTs < 31) return; // battery saver: about 30 frames a second
  lastFrameTs = ts;
  timer.update(ts);
  const dt = Math.min(0.05, timer.getDelta());
  elapsed += dt; U_TIME.value = elapsed;
  renderer.info.reset();
  const t0 = performance.now();
  loadingTick();
  if (!levelReady) { perfTick(dt, 0); return; }
  // DBG.turbo runs extra fixed simulation steps per rendered frame (used by the autoplay test bots)
  const steps = 1 + (DBG.turbo | 0);
  for (let st = 0; st < steps; st++) simTick(st ? 0.05 : dt);
  const gdt = dt * (hitStop > 0 ? 0.06 : 1) * (slowT > 0 ? 0.3 : 1); // effects follow the slowed clock too
  for (const s of spinners) s.rotation.y += dt * (s.userData.spin || 1);
  updParts(gdt); updSwings(dt); updRings(dt); updVfx(dt); if (started) onlineTick(dt); updTorchLights(dt); updBlobs(); updLock();
  if (!started && LV.type === 'town' && !$('#title').hidden) titleFly(dt); else if (P.mesh) updCamera(dt);
  updTrail(gdt); updFacers();
  musicTick(); ambTick(dt);
  // shader time, point-size scale and the things that follow the camera
  const ps = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  burstSys.pts.material.uniforms.uScale.value = ps; ambientSys.m.uniforms.uScale.value = ps;
  ambientSys.m.uniforms.uTime.value = elapsed; ambientSys.m.uniforms.uCenter.value.set(viewX(), 0, viewZ());
  for (const fm of FLAME_MATS) { fm.uniforms.uTime.value = elapsed; fm.uniforms.uScale.value = ps; }
  sky.position.copy(camera.position);
  if (LV.type === 'town' && sun.castShadow) { // keep the sun's shadow box centred on the player, snapped to texels to avoid shimmer
    const step = 44 / sun.shadow.mapSize.x, sx = Math.round(viewX() / step) * step, sz = Math.round(viewZ() / step) * step;
    sun.position.set(sx + sunOff.x, sunOff.y, sz + sunOff.z); sun.target.position.set(sx, 0, sz);
  }
  Post.render();
  updOverlays(dt); updLockMark();
  updHints(dt);
  hudT -= dt; if (hudT <= 0) { hudT = 0.1; hud(); }
  perfTick(dt, performance.now() - t0);
}

// ================= boot =================
function boot(data) {
  window.bootProgress && window.bootProgress(0.5, 'Building Hearthdeep');
  applyA11y(); initOnline();
  // the web version is retired: a phone that once installed it drops its offline copy (the app needs none)
  if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
  if (window.caches && caches.keys) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
  applyQuality();
  renderer.setPixelRatio(perf.ratio);
  resize();
  $('#crosshair').hidden = true;
  const saved = (data && data.S) || loadSave();
  if (saved) { S = normalizeSave(saved); fixUid(); setClassSkills(); buildActionBar(); ST = calcStats(); loadTown(); }
  else freshHero();
  if (data && data.started) { begin(); } else showTitle();
  window.bootProgress && window.bootProgress(0.7, 'Lighting the lanterns'); // shaders compile next (warmLevel); bootDone follows in loadingTick
  renderer.setAnimationLoop(frame);
}
if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(() => ({ S, started }));
if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(boot); else boot((window.claude && window.claude.hot && window.claude.hot.data) || {});
return { get S() { return S; }, get RUN() { return RUN; }, get P() { return P; }, get LV() { return LV; }, enemies, renderer, startDelve, begin, freshHero, openPanel, closePanel, loadDungeon, get ready() { return levelReady; }, perf, debug: { partyJoin, partyLeave, get camZoom() { return camZoom; }, haptic, damageEnemy, parseRiftCode, setTouchMode, returnToTown, afterGear, DBG, stick, interacts, interact, usePotion, get skillCd() { return skillCd; }, isPaused, snapCamera, nextFloor, loadTown, rollCaravan, startRift, startArena, die, gainXP, hurtPlayer, calcStats, xpNeed, ARCH, BIOMES, genItem, makeSetItem, scene, sun, hemi, sky, walkable, spawnEnemy, bossPattern, get LVL() { return LV; }, applyTimeOfDay, get pet() { return pet; }, villagers, zones, chooseClass, playerAttack, CAM, setCamMode, useSkill, cycleLock, get lockT() { return lockT; }, corpses, skillCd, questEvent, makeQuestOffers, claimQuest, get trail() { return trail; }, spawnDrop, bossIntro, LEGENDS, ascend, gainParagon, GUARDIANS, season, minions, remains, initOnline, setQuality, serverPick, serverClose, SERVERS, todPhase, worldWeather, todName, ONLINE, COOP, step(dt) { simTick(dt); onlineTick(dt); }, get drops() { return drops; } } };
