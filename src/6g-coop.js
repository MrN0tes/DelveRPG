// ================= co-op: one set of foes for the whole party =================
// In a server rift or a co-op delve, everyone on the same floor fights the same monsters. The floor and its foes come
// from the run's seed, so every player starts with an identical set, numbered here in spawn order (e.nid). One player on the
// floor runs the foes (the "host": whoever reached the floor first): their game moves them, picks their attacks and
// owns their health, aiming each foe at whichever party member is nearest. About eight times a second it writes a
// snapshot of every awake foe; the others draw the foes where the snapshot says and send their own hits to the host.
// Projectiles and ground markers are copied to everyone and each game checks them against its own hero; a melee blow
// aimed at a friend is sent to that friend. When a foe dies, every player on the floor gets the kill, XP and loot.
// Realtime Database: rooms/{code}/co/{floor}/st holds the snapshot, rooms/{code}/co/{floor}/ev the events.
const COOP = { on: false, host: false, hostId: '', started: false, sk: '', arrive: 0, skew: 0, skewOn: false, mult: 1, off: [], st: null, ev: null,
  byNid: new Map(), hseq: 0, out: [], outT: 0, snapT: 0, dead: [], pendDead: new Map(), here: [], applying: false, netSpawn: false, netTele: false,
  redirect: null, tgt: new WeakMap(), flows: new Map(), used: new Set(), netAct: false, noDrops: false, netDrop: false, dseq: 0 };
const COOP_SNAP = 0.125, COOP_FLUSH = 0.1, COOP_LAG = 0.1; // seconds: snapshot rate, event batching, and how far a copied shot is moved on to make up for the trip
const COOP_CAST = { t: 0, tick() {} }; // what a follower's foe "casts": only its pose is shown, the host's game runs the spell
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;

// --- the floor: numbering, and the tally of who has fallen ---
function coopFloorReset() { coopStop(); COOP.started = false; COOP.byNid.clear(); COOP.dead = []; COOP.pendDead.clear(); COOP.flows.clear(); COOP.mult = 1; COOP.used.clear(); }
function coopFloorStart() { // after the floor is populated: the same foes in the same order on every machine
  enemies.forEach((e, k) => { e.nid = String(k); COOP.byNid.set(e.nid, e); });
  COOP.started = true; COOP.hseq = 0; COOP.arrive = Date.now() + COOP.skew;
}
const coopFollower = () => COOP.on && !COOP.host;
const coopPeers = (sc) => ONLINE.peers.filter((p) => p.presence && p.presence.sc === sc && typeof p.presence.x === 'number');
// someone watching this floor (see spectating in 6f-online): they get the snapshots but are never a target, a host or a reason for tougher foes
const isWatcher = (p) => !!(p.presence && p.presence.spec);

// --- every frame: who is here, who runs the foes, and what to send ---
function coopTick(dt) {
  if (!COOP.skewOn && FB.rtdb) { COOP.skewOn = true; FB.D.onValue(FB.D.ref(FB.rtdb, '.info/serverTimeOffset'), (s) => { COOP.skew = +s.val() || 0; }); }
  const sc = partyScene(), live = !!(ONLINE.party && FB.rtdb && COOP.started && LV && LV.type === 'dungeon' && (sc.startsWith('rift:') || sc.startsWith('dv:') || sc.startsWith('pit:') || sc.startsWith('solo:')));
  if (live && !RUN.spec) { // foes grow tougher for each friend in this rift or delve (only ever up, so a friend stepping out does not heal them)
    const pre = sc.slice(0, sc.lastIndexOf(':') + 1), n = 1 + ONLINE.peers.filter((p) => !isWatcher(p) && String((p.presence && p.presence.sc) || '').startsWith(pre)).length, mult = 1 + 0.6 * (n - 1);
    if (mult > COOP.mult) { const k = mult / COOP.mult; for (const e of enemies) if (!e.dead) { e.hp *= k; e.maxHp *= k; } COOP.mult = mult; }
  }
  const here = live ? coopPeers(sc) : [];
  if (!here.length) { if (COOP.on) { const was = COOP.host; coopStop(); if (!was) coopSanitize(); } return; }
  if (!COOP.on || COOP.sk !== sc) coopStart(sc);
  const players = here.filter((p) => !isWatcher(p));
  COOP.here = players;
  // the host is whoever got here first, among those still standing (a fallen host would stall the floor, or the Pit's waves)
  // and still answering: a game that stops (a closed or hidden tab, a lost connection) stops refreshing its presence,
  // which every game refreshes at least every two seconds; after 4.5 silent seconds it is passed over until it is back
  const now = Date.now() + COOP.skew, awake = (p) => !(+p.presence.t > 0) || now - p.presence.t < 4500;
  const pickHost = (alive) => {
    let best = (alive && P.dead) || RUN.spec ? null : { id: ONLINE.me, ca: COOP.arrive };
    for (const p of players) { if (!awake(p) || (alive && !(+p.presence.hp > 0))) continue; const ca = +p.presence.ca || Infinity; if (!best || ca < best.ca || (ca === best.ca && p.by < best.id)) best = { id: p.by, ca }; }
    return best;
  };
  const best = pickHost(true) || pickHost(false);
  if (!best) { COOP.hostId = ''; COOP.host = false; return; } // only watchers left here
  COOP.hostId = best.id;
  const host = best.id === ONLINE.me;
  if (host !== COOP.host) { if (host) coopSanitize(); COOP.host = host; }
  if (host) { COOP.snapT -= dt; if (COOP.snapT <= 0) { COOP.snapT = COOP_SNAP; coopSnapSend(); } }
  else coopPendDead();
  COOP.outT -= dt; if (COOP.outT <= 0 && COOP.out.length) { COOP.outT = COOP_FLUSH; coopFlush(); }
}
function coopStart(sc) {
  coopStop();
  const D = FB.D, base = `rooms/${ONLINE.code}/co/${sc.replace(/[.#$[\]/:]/g, '_')}`;
  Object.assign(COOP, { on: true, sk: sc, host: false, hostId: '', st: D.ref(FB.rtdb, base + '/st'), ev: D.ref(FB.rtdb, base + '/ev'), out: [], snapT: 0, outT: 0 });
  COOP.off.push(D.onValue(COOP.st, (s) => coopSnap(s.val())));
  const since = D.push(COOP.ev).key; // only what is sent from now on (push ids sort by time)
  COOP.off.push(D.onChildAdded(D.query(COOP.ev, D.orderByKey(), D.startAfter(since)), (s) => coopEvents(s.val())));
}
function coopStop() {
  if (COOP.host && COOP.st) FB.D.remove(COOP.st).catch(() => {}); // servers are long-lived rooms: leave no stale snapshot behind
  for (const f of COOP.off) f(); Object.assign(COOP, { off: [], on: false, host: false, hostId: '', sk: '', out: [], st: null, ev: null, here: [] }); }
function coopSanitize() { // taking over the foes (or going solo) after only drawing them: drop the borrowed poses, keep where they stand
  for (const e of enemies) {
    if (e.tx !== undefined) { e.x = e.tx; e.z = e.tz; }
    e.tx = e.tz = undefined; e.wind = 0; e.windCharge = 0; e.charging = 0; e.leapW = 0; e.hopT = 0; e.hopY = 0;
    if (e.casting === COOP_CAST) e.casting = null;
  }
}
const coopSend = (m) => { if (COOP.on) COOP.out.push(m); };
function coopFlush() {
  const D = FB.D, list = COOP.out; COOP.out = [];
  const ref = D.push(COOP.ev);
  D.set(ref, { by: ONLINE.me, t: D.serverTimestamp(), l: JSON.stringify(list) }).then(() => setTimeout(() => D.remove(ref).catch(() => {}), 15000)).catch(() => {});
}

// --- host: the snapshot ---
function coopSnapSend() {
  const rows = [];
  for (const e of enemies) {
    if (e.dead || !e.awake || e.nid == null) continue;
    const fl = (e.wind > 0 || e.windCharge > 0 || e.fuse > 0 ? 1 : 0) | (e.casting ? 2 : 0) | (e.charging > 0 ? 4 : 0);
    let r = `${e.nid},${Math.round(e.x * 10)},${Math.round(e.z * 10)},${Math.round(e.face * 100)},${Math.round(clamp(e.hp / e.maxHp, 0, 1) * 1000)},${fl},${Math.round((e.hopY || 0) * 10)}`;
    if (e.nid[0] === 'h') r += `,${e.arch},${e.boss ? 'b' : e.leader ? 'l' : e.champ ? 'c' : ''}`; // a foe that appeared mid-fight: what it is
    rows.push(r);
  }
  FB.D.set(COOP.st, { by: ONLINE.me, e: rows.join(';'), d: COOP.dead.join(','), u: [...COOP.used].join(';') }).catch(() => {});
}
// --- follower: drawing the host's foes ---
function coopSnap(v) {
  if (!v || !COOP.on) return;
  if (COOP.host || v.by !== COOP.hostId) return;
  for (const k of String(v.u || '').split(';')) if (k && !COOP.used.has(k)) coopActIn(k); // chests, shrines and the like used before you arrived
  for (const n of String(v.d || '').split(',')) { const e = n && COOP.byNid.get(n); if (e && !e.dead && !COOP.pendDead.has(n)) COOP.pendDead.set(n, performance.now()); }
  for (const row of String(v.e || '').split(';')) {
    if (!row) continue;
    const f = row.split(','), n = f[0], x = +f[1] / 10, z = +f[2] / 10;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    let e = COOP.byNid.get(n);
    if (!e) {
      if (n[0] !== 'h' || !ARCH[f[7]]) continue;
      COOP.netSpawn = true; try { e = spawnEnemy(f[7], x, z, { boss: f[8] === 'b', leader: f[8] === 'l', champ: f[8] === 'c' }); } finally { COOP.netSpawn = false; }
      e.nid = n; COOP.byNid.set(n, e); e.awake = true;
    }
    if (e.dead) continue;
    if (!e.awake) wake(e);
    e.tx = x; e.tz = z; e.tf = +f[3] / 100 || 0; e.nfl = +f[5] | 0; e.hopY = (+f[6] || 0) / 10;
    const hp = clamp(+f[4] / 1000, 0, 1) * e.maxHp; if (hp < e.maxHp) ensureBar(e); e.hp = Math.max(1, hp);
  }
}
function coopPendDead() { // a foe the host lists as fallen but whose death was never heard (it fell before you arrived): it simply goes
  const now = performance.now();
  for (const [n, t] of COOP.pendDead) {
    const e = COOP.byNid.get(n); if (!e || e.dead) { COOP.pendDead.delete(n); continue; }
    if (now - t > 2500) { COOP.pendDead.delete(n); e.dead = true; disposeEnemy(e); if (e === lockT) updLock(); }
  }
}
function coopFollow(e, dt) {
  if (e.tx === undefined) { e.bob += dt; e.mesh.position.y = Math.sin(e.bob * 2) * 0.02; return; } // asleep, as far as the host has said
  const dx = e.tx - e.x, dz = e.tz - e.z, d = Math.hypot(dx, dz);
  let mx = 0, mz = 0;
  if (d > 8) { e.x = e.tx; e.z = e.tz; } // a late snapshot no longer makes a foe blink across the room
  else if (d > 0.02) { const k = Math.min(1, dt * (d > 2 ? 14 : 10)); e.x += dx * k; e.z += dz * k; mx = dx * k / Math.max(dt, 1e-3); mz = dz * k / Math.max(dt, 1e-3); }
  e.face = e.tf; const f = e.nfl | 0;
  e.wind = f & 1 ? 0.1 : 0; e.casting = f & 2 ? COOP_CAST : null; e.charging = f & 4 ? 0.1 : 0;
  enemyLook(e, dt, mx, mz);
}
// --- host: aiming each foe at the nearest party member ---
function coopUpdEnemy(e, dt) {
  if (!COOP.on) { updEnemy(e, dt); return; }
  if (!COOP.host) { coopFollow(e, dt); return; }
  const t = coopTarget(e);
  if (!t) { updEnemy(e, dt); return; }
  // the foe's own code chases and strikes "the player": for this foe, for this moment, that is the friend
  const px = P.x, pz = P.z, kx = P.kx, kz = P.kz, fl = flow;
  P.x = t.x; P.z = t.z; flow = coopFlow(t); COOP.redirect = t;
  try { updEnemy(e, dt); } finally { P.x = px; P.z = pz; P.kx = kx; P.kz = kz; flow = fl; COOP.redirect = null; }
}
function coopTarget(e) {
  const now = performance.now(), cur = COOP.tgt.get(e);
  const peer = (id) => { const p = COOP.here.find((q) => q.by === id); return p && +p.presence.hp > 0 ? p.presence : null; };
  if (cur && now - cur.t < 1200) { // keep a target a moment, so a foe between two players does not dither
    if (!cur.peer && !P.dead) return null;
    const q = cur.peer && peer(cur.peer); if (q) return { id: cur.peer, x: q.x, z: q.z };
  }
  let best = P.dead ? null : { peer: null, d: Math.hypot(P.x - e.x, P.z - e.z) };
  for (const p of COOP.here) { const q = p.presence; if (!(+q.hp > 0)) continue; const d = Math.hypot(q.x - e.x, q.z - e.z); if (!best || d < best.d - 0.5) best = { peer: p.by, d }; }
  COOP.tgt.set(e, { peer: best ? best.peer : null, t: now });
  const q = best && best.peer && peer(best.peer);
  return q ? { id: best.peer, x: q.x, z: q.z } : null;
}
function coopFlow(t) { // a path-finding field toward a friend, like the one the game keeps toward you
  const W = LV.w, H = LV.h, now = performance.now(), s = tidx(t.x, t.z);
  let c = COOP.flows.get(t.id);
  if (c && c.f.length === W * H && (c.s === s || now - c.at < 350)) return c.f;
  if (!c || c.f.length !== W * H) { c = { f: new Int16Array(W * H), q: new Int32Array(W * H) }; COOP.flows.set(t.id, c); }
  c.s = s; c.at = now;
  const f = c.f, q = c.q; f.fill(-1);
  if (LV.g[s] !== 1) return f;
  let h = 0, tl = 0; f[s] = 0; q[tl++] = s;
  while (h < tl) {
    const i = q[h++], cd = f[i]; if (cd > 45) continue;
    const x = i % W;
    if (x > 0 && LV.g[i - 1] === 1 && f[i - 1] < 0) { f[i - 1] = cd + 1; q[tl++] = i - 1; }
    if (x < W - 1 && LV.g[i + 1] === 1 && f[i + 1] < 0) { f[i + 1] = cd + 1; q[tl++] = i + 1; }
    if (i >= W && LV.g[i - W] === 1 && f[i - W] < 0) { f[i - W] = cd + 1; q[tl++] = i - W; }
    if (i < W * (H - 1) && LV.g[i + W] === 1 && f[i + W] < 0) { f[i + W] = cd + 1; q[tl++] = i + W; }
  }
  return f;
}

// --- hooks the combat code calls ---
// spawnEnemy, last step: a foe that appears mid-floor gets a party-wide number; a follower's game never makes its own
function coopSpawned(e) {
  if (!COOP.started || COOP.netSpawn) return false;
  if (coopFollower()) { disposeEnemy(e); e.dead = true; return true; }
  e.nid = 'h' + String(ONLINE.me || 'x').slice(0, 5) + '-' + COOP.hseq++; COOP.byNid.set(e.nid, e);
  return false;
}
// damageEnemy, first step on a follower: show the blow here at once, and send it to the host
function coopHit(e, d, crit, kb, nx, nz, proc, kind) {
  const m = { k: 'hit', n: e.nid, d: r1(d), kb: r1(kb || 0), nx: r2(nx || 0), nz: r2(nz || 0), kd: kind || null, el: elemOf(kind) };
  if (crit) m.c = 1; if (proc) m.p = 1;
  const shown = d * (1 - e.arm) * (e.wardT > 0 ? 0.5 : 1);
  e.flashT = 0.1; e.hitT = 0.16; ensureBar(e);
  floatNum(e.x, e.h * e.scale + 0.2, e.z, fmt(Math.max(1, shown)), crit ? 'crit' : kind === 'burn' ? 'xp' : '');
  if (proc) { // your own on-hit effects: what heals or powers you happens here; what burns or chills the foe goes with the blow
    burst(e.x, 0.9, e.z, e.color, 4, 3, 0.1); sfx('hit');
    if (ST.ls > 0) healPlayer(shown * ST.ls / 100, true);
    if (Math.random() * 100 < ST.burn) m.bu = r1(ST.dmg * 0.3 * ST.burnM);
    if (Math.random() * 100 < ST.chill) m.ch = 1;
    if (ST.powers.chain && chance(0.3)) withElem('shock', () => chainLightning(e, d * 0.6));
    if (ST.powers.frenzy) { P.frenzy = Math.min(10, P.frenzy + 1); P.frenzyT = 2; }
  }
  if (e.nid != null) coopSend(m);
}
// killEnemy, first step: the host tells everyone (and remembers, for friends who arrive later)
function coopKilled(e, noLoot) {
  if (!COOP.started || e.nid == null || coopFollower()) return;
  COOP.dead.push(e.nid);
  if (COOP.on) coopSend({ k: 'kill', n: e.nid, nl: noLoot ? 1 : 0, x: e.exploded ? 1 : 0 });
}
// hurtPlayer, first step on the host: a blow meant for a friend goes to the friend
function coopHurtFriend(d, src) {
  if (!COOP.redirect) return false;
  coopSend({ k: 'hurt', to: COOP.redirect.id, d: r1(d), n: src && src.nid != null ? src.nid : null });
  return true;
}
// enemyFire and telegraph on the host: copied to everyone; a follower's game makes none of its own
function coopShot(o) { if (COOP.on && COOP.host) coopSend({ k: 'p', x: r2(o.x), z: r2(o.z), a: r2(o.a), s: o.spd, d: r1(o.dmg), sz: o.size, c: o.col, l: o.life, n: o.src && o.src.nid }); }
function coopTele(x, z, r, T, dmg, o) {
  if (o.player || COOP.netTele || !COOP.on) return false;
  if (COOP.host) { coopSend({ k: 't', x: r2(x), z: r2(z), r, T, d: r1(dmg), c: o.col || 0, v: o.visualOnly ? 1 : 0 }); return false; }
  return true; // a follower: the host's marker will arrive
}

// --- incoming events ---
function coopEvents(v) {
  if (!v || v.by === ONLINE.me || !COOP.on) return;
  let list; try { list = JSON.parse(v.l); } catch (err) { return; }
  if (!Array.isArray(list)) return;
  for (const m of list.slice(0, 500)) { if (m && typeof m === 'object') { try { coopEvent(m); } catch (err) { /* one bad message is skipped */ } } }
}
function coopEvent(m) {
  const e = m.n != null ? COOP.byNid.get(String(m.n)) : null;
  switch (m.k) {
    case 'hit': { // a friend's blow on a foe this game runs
      if (!COOP.host || !e || e.dead) return;
      COOP.applying = true;
      try { withElem(typeof m.el === 'string' ? m.el : null, () => damageEnemy(e, Math.max(0, +m.d || 0), !!m.c, +m.kb || 0, +m.nx || 0, +m.nz || 0, !!m.p, m.kd || undefined)); }
      finally { COOP.applying = false; }
      if (!e.dead) { if (+m.bu > 0) { e.burnT = 3; e.burnD = +m.bu; } if (m.ch) chillEnemy(e, 2.5); }
      return;
    }
    case 'kill': { // the host says a foe fell: your kill too, with your own XP (its loot is the host's to drop, for everyone)
      if (COOP.host || !e || e.dead) return;
      COOP.pendDead.delete(String(m.n));
      if (m.x) e.exploded = true;
      e.hp = 0; COOP.noDrops = true;
      try { killEnemy(e, !!m.nl); } finally { COOP.noDrops = false; }
      return;
    }
    case 'ia': if (typeof m.s === 'string') coopActIn(m.s, m.who); return; // a friend used a chest, shrine, spring, altar or vein
    case 'drop': coopDropIn(m); return;
    case 'pick': { const i = drops.findIndex((q) => q.nid === m.id); if (i >= 0) { const D = drops[i]; if (D.lbl) removeLabel(D.lbl); world.remove(D.g); drops.splice(i, 1); } return; }
    case 'amb': if (!COOP.host && RUN && RUN.ambush) ambushDone(); return; // the host's game won the altar's waves
    case 'pw': { // the Pit: the host called the next wave
      if (COOP.host || !RUN || !RUN.arena) return;
      const w = +m.w | 0, d = +m.d | 0; if (w < 1 || d < 1) return;
      if (+m.b > 0) RUN.arena.base = +m.b | 0;
      arenaWaveShow(w, d, +m.n | 0); return;
    }
    case 'pc': if (!COOP.host && RUN && RUN.arena && (+m.w | 0) === RUN.arena.wave && !RUN.arena.exit) arenaCleared(); return; // the wave is won: your rewards and a way out
    case 'hurt': if (m.to === ONLINE.me) hurtPlayer(Math.max(0, +m.d || 0), e || null); return;
    case 'p': {
      if (COOP.host) return;
      const a = +m.a, s = +m.s || 9, x = +m.x + Math.sin(a) * s * COOP_LAG, z = +m.z + Math.cos(a) * s * COOP_LAG;
      if ([a, x, z].every(Number.isFinite)) spawnProj({ x, z, a, spd: s, dmg: Math.max(0, +m.d || 0), owner: 'e', size: clamp(+m.sz || 0.2, 0.05, 1), col: +m.c || 0xffffff, src: e, life: Math.max(0.1, (+m.l || 3) - COOP_LAG) });
      return;
    }
    case 't': {
      if (COOP.host || ![+m.x, +m.z, +m.r, +m.T].every(Number.isFinite)) return;
      COOP.netTele = true;
      try { telegraph(+m.x, +m.z, clamp(+m.r, 0.2, 12), clamp(+m.T, 0.05, 5), Math.max(0, +m.d || 0), { col: +m.c || undefined, visualOnly: !!m.v }); } finally { COOP.netTele = false; }
      return;
    }
  }
}

// --- one world for the party: chests, veins, shrines, springs and cursed altars are used once, by anyone, for everyone ---
// Floors come from the same seed, so each object is known by its kind and spot. A chest or vein spills its loot for the
// whole party (the opener's game makes it); a shrine's blessing, a spring's healing and an altar's ambush reach everyone.
const COOP_SHARED = { chest: 1, node: 1, shrine: 1, altar: 1, spring: 1 };
const iaKey = (o) => `${o.kind}:${Math.round(o.x * 10)},${Math.round(o.z * 10)}`;
function coopActed(o) { // you used it: tell the party
  if (!COOP_SHARED[o.kind] || !LV || LV.type !== 'dungeon') return;
  COOP.used.add(iaKey(o));
  if (COOP.on && !COOP.netAct) coopSend({ k: 'ia', s: iaKey(o), who: ONLINE.name || '' });
}
function coopActIn(key, who) { // a friend used it: the same thing happens here, without a second helping of loot
  COOP.used.add(key);
  const o = interacts.find((q) => !q.dead && COOP_SHARED[q.kind] && iaKey(q) === key); if (!o) return;
  if (RUN && RUN.spec && o.kind !== 'chest') { o.dead = true; return; } // a watcher sees it used, and gets no blessing
  COOP.netAct = true; COOP.noDrops = o.kind === 'chest' || o.kind === 'node';
  try { o.act(o); } finally { COOP.netAct = false; COOP.noDrops = false; }
  if (who && typeof who === 'string' && o.kind === 'chest') toast(`${who.slice(0, 16)} opened a chest.`, 'var(--muted)');
}
// loot on the ground: whoever's game drops it tells the party; whoever picks it up takes it for good
function coopDropOut(D) {
  if (!COOP.on || COOP.netDrop || !LV || LV.type !== 'dungeon') return;
  D.nid = String(ONLINE.me || 'x').slice(0, 5) + '-' + COOP.dseq++;
  coopSend({ k: 'drop', id: D.nid, x: r2(D.x), z: r2(D.z), data: D.data });
}
function coopDropIn(m) {
  const v = m.data; if (!v || typeof v !== 'object' || typeof m.id !== 'string' || !Number.isFinite(+m.x) || !Number.isFinite(+m.z)) return;
  let data = null;
  if (+v.gold > 0) data = { gold: Math.min(1e9, Math.round(+v.gold)) };
  else if (typeof v.mat === 'string' && MATS[v.mat]) data = { mat: v.mat, n: clamp(+v.n | 0, 1, 99) };
  else if (typeof v.gem === 'string' && GEMS[gemSplit(v.gem)[0]]) data = { gem: v.gem };
  else if (v.potion) data = { potion: 1 };
  else if (+v.token > 0) data = { token: clamp(+v.token | 0, 1, 99) };
  else if (v.item && typeof v.item === 'object' && SLOTS.includes(v.item.slot) && Array.isArray(v.item.aff) && Number.isFinite(v.item.il) && RAR[v.item.rarity]) data = { item: Object.assign({}, v.item, { id: uid++ }) };
  if (!data || drops.some((q) => q.nid === m.id)) return;
  COOP.netDrop = true;
  try { const D = spawnDrop(+m.x, +m.z, data); if (D) { D.nid = m.id; D.x = +m.x; D.z = +m.z; D.g.position.x = D.x; D.g.position.z = D.z; } } finally { COOP.netDrop = false; }
}
const coopPicked = (D) => { if (D.nid && COOP.on) coopSend({ k: 'pick', id: D.nid }); };
