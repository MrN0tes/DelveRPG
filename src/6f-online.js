// ================= online play: three servers of up to eight players =================
// Runs on Firebase. Each browser signs in anonymously and keeps its id; a display name lives in Firestore
// (players/{uid}). A server is a live room in the Realtime Database (rooms/{code}/peers and rooms/{code}/msgs)
// with a fixed code. After choosing a save the player must pick a server (serverPick); Back returns to the main menu.
// The web config comes from <meta name="delve-firebase"> in src/head.html; firebase/*.rules guard the data.
// window.DELVE_OFFLINE = true (set before the game starts) keeps it offline: the smoke test uses it.
// With no config, or no connection, the game stays single-player. Everything another player sends is untrusted data.
const ONLINE = { ready: false, user: null, room: null, me: null, party: null, code: '', peers: [], avatars: new Map(), invite: null, sentT: 0, name: '', names: new Map(), msg: '', typed: '' };
const PARTY_RE = /^[a-z0-9]{5}$/;

const FB = { uid: null, F: null, D: null, fs: null, rtdb: null };
const FB_SDK = './vendor/firebase/'; // shipped inside the app (tools/vendor-libs.mjs), nothing is downloaded
const fbConfig = () => { if (window.DELVE_OFFLINE) return null; const m = document.querySelector('meta[name="delve-firebase"]'); try { const c = JSON.parse((m && m.content) || 'null'); return c && c.apiKey && c.projectId ? c : null; } catch (err) { return null; } };
async function initFbOnline(cfg) {
  try {
    const [A, Au, F, D] = await Promise.all(['app', 'auth', 'firestore', 'database'].map((m) => import(FB_SDK + 'firebase-' + m + '.js')));
    const app = A.initializeApp(cfg);
    // In the iOS app getAuth() never finishes starting: it waits for the web sign-in popup helper, which
    // cannot load there. initializeAuth without that helper works, and anonymous sign-in needs no popup.
    const auth = NATIVE_APP ? Au.initializeAuth(app, { persistence: [Au.indexedDBLocalPersistence, Au.browserLocalPersistence] }) : Au.getAuth(app);
    const signIn = (async () => auth.currentUser || (await new Promise((ok) => { const off = Au.onAuthStateChanged(auth, (u) => { off(); ok(u); }); })) || (await Au.signInAnonymously(auth)).user)();
    // If sign-in hangs for any other reason, say so instead of showing "Connecting…" forever.
    const user = await Promise.race([signIn, new Promise((_, no) => setTimeout(() => no(new Error('sign-in timed out')), 20000))]);
    Object.assign(FB, { uid: user.uid, F, D, Au, auth, fs: F.getFirestore(app), rtdb: cfg.databaseURL ? D.getDatabase(app) : null });
    if (FB.rtdb) D.onValue(D.ref(FB.rtdb, '.info/serverTimeOffset'), (s) => { FB.skew = +s.val() || 0; }); // phone clocks drift: judge "last seen" by the server's
  } catch (err) { console.warn('Online play is off: Firebase could not start.', err); ONLINE.failed = true; serverDraw(); nameBox(); return; }
  try { const s = await FB.F.getDoc(FB.F.doc(FB.fs, 'players', FB.uid)); ONLINE.name = s.exists() ? String(s.data().name || '') : ''; ONLINE.names.set(FB.uid, ONLINE.name); } catch (err) { /* the name can be set again in the Online panel */ }
  Object.assign(ONLINE, { user: fbUser, room: FB.rtdb ? fbRoom() : null, me: FB.uid, ready: !!FB.rtdb });
  document.body.classList.toggle('online', ONLINE.ready);
  if (Panel.kind === 'online') renderPanel();
  if (PICK.on) serverWatch();
  nameBox();
}
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]{0,14}[\p{L}\p{N}]$/u;
// --- keeping names clean (App Store rule 1.2: players see each other's names) ---
// Words no name may contain (anywhere) or be (as a whole word), stored rot13 so the source does not spell them out.
// Names are compared lower-cased, without accents, with look-alike digits read as letters and repeats squeezed.
const rot13 = (s) => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const squeeze = (s) => s.replace(/(.)\1+/g, '$1');
const BAN_IN = 'shpx shx spx fuvg ovgpu phag chffl juber fyhg onfgneq nffubyr avttre avttn snttbg ergneq cravf intvan cbea anmv uvgyre xvxr puvax jrgonpx genaal gjng jnax wvmm zbyrfg crqbcuvyr cnrqb pbpxfhpx zbgures qvyqb ubeal qvpx obbo encvfg xvyylbhefrys'.split(' ').map((w) => squeeze(rot13(w)));
const BAN_WORD = new Set('snt encr encrq phz frk frkl gvgf nany ahqr anxrq xlf xxx urvy fcvp qlxr pbpx nff crqb ubr gubg pbba tbbx wnc abapr cevpx cvff penc'.split(' ').map((w) => squeeze(rot13(w))));
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'l' };
function nameBanned(n) {
  const low = String(n || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[0-9@$!|]/g, (c) => LEET[c] || c);
  const words = low.split(/[^a-z]+/).filter(Boolean).map(squeeze), all = squeeze(low.replace(/[^a-z]/g, ''));
  return BAN_IN.some((w) => all.includes(w)) || words.some((w) => BAN_WORD.has(w)) || BAN_WORD.has(all);
}
const cleanName = (n) => (typeof n === 'string' && NAME_RE.test(n) && !nameBanned(n) ? n : ''); // what may be shown
// Blocking: a blocked player is never drawn, named or heard from (invites included). Kept on this device.
const blocked = () => (SET.blocked && typeof SET.blocked === 'object' ? SET.blocked : (SET.blocked = {}));
const isBlocked = (id) => !!id && Object.prototype.hasOwnProperty.call(blocked(), id);
function blockPlayer(id, nm) { if (!id || id === ONLINE.me) return; blocked()[id] = String(nm || 'A delver').slice(0, 16); saveSettings(); const A = ONLINE.avatars.get(id); if (A) { dropAvatar(A); ONLINE.avatars.delete(id); } }
function unblockPlayer(id) { delete blocked()[id]; saveSettings(); }
async function reportPlayer(id, nm) { // a report reaches the moderation queue (Firestore reports/), and blocks them for you
  if (!id || id === ONLINE.me) return;
  try { await FB.F.addDoc(FB.F.collection(FB.fs, 'reports'), { by: FB.uid, who: String(id), name: String(nm || '').slice(0, 16), at: FB.F.serverTimestamp() }); }
  catch (err) { toast('The report could not be sent. Try again in a moment.', 'var(--bad)'); return; }
  blockPlayer(id, nm); toast('Thanks. The player was reported and blocked.', 'var(--ok)');
}
async function fbRename(name) {
  name = String(name || '').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) { const e = new Error('bad name'); e.status = 422; throw e; }
  if (nameBanned(name)) { const e = new Error('banned name'); e.status = 451; throw e; }
  await FB.F.setDoc(FB.F.doc(FB.fs, 'players', FB.uid), { name });
  ONLINE.name = name; ONLINE.names.set(FB.uid, name); return name;
}
const fbUser = {
  async id() { return FB.uid; },
  async profiles(ids) {
    const miss = ids.filter((i) => i && !ONLINE.names.has(i));
    await Promise.all(miss.map(async (i) => { try { const s = await FB.F.getDoc(FB.F.doc(FB.fs, 'players', i)); ONLINE.names.set(i, s.exists() ? cleanName(String(s.data().name || '')) : ''); } catch (err) { /* stays blank */ } }));
    const out = {}; for (const i of ids) out[i] = { name: ONLINE.names.get(i) || '' }; return out;
  },
};
function fbRoom() {
  const D = FB.D, db = FB.rtdb;
  return {
    async join(name) {
      const code = String(name).replace(/^hd-party-/, ''), base = 'rooms/' + code;
      const meRef = D.ref(db, `${base}/peers/${FB.uid}`), peersRef = D.ref(db, base + '/peers'), msgsRef = D.ref(db, base + '/msgs');
      const cur = (await D.get(peersRef)).val() || {};
      if (livePeers(Object.fromEntries(Object.entries(cur).filter(([k]) => k !== FB.uid))) >= SERVER_MAX - 1) { const e = new Error('full'); e.status = 409; throw e; }
      const mk = (id, v) => ({ peer: id, by: id, isMe: id === FB.uid, presence: v || {} });
      const R = { known: new Map(), peersCb: null, handlers: {}, off: [], last: '', lastT: 0, gone: false, ready: false, timer: 0,
        onPeers(cb) { R.peersCb = cb; }, on(ev, cb) { R.handlers[ev] = cb; },
        presence(p) { // sent only when something changed, and at least every two seconds so the room knows you are there (see coopTick)
          if (R.gone) return Promise.resolve();
          const s = JSON.stringify(p), t = performance.now(); if (s === R.last && t - R.lastT < 2000) return Promise.resolve();
          R.last = s; R.lastT = t; return D.set(meRef, Object.assign(JSON.parse(s), { t: D.serverTimestamp() }));
        },
        emit(ev, data) { return D.set(D.push(msgsRef), { by: FB.uid, data: data == null ? null : JSON.parse(JSON.stringify(data)), t: D.serverTimestamp() }); },
        async leave() { R.gone = true; clearInterval(R.timer); R.off.forEach((f) => f()); try { await D.onDisconnect(meRef).cancel(); await D.remove(meRef); } catch (err) { /* the database drops us when the tab goes */ } } };
      // A player whose game has not checked in for ten minutes is gone (a phone that lost its connection for good):
      // they are not listed, drawn or counted.
      const fire = (joined, left) => { if (R.ready && R.peersCb && !R.gone) R.peersCb({ peers: [...R.known.values()].filter((p) => p.isMe || peerFresh(p.presence)), joined: joined.filter((p) => peerFresh(p.presence)), left }); };
      for (const [id, v] of Object.entries(cur)) R.known.set(id, mk(id, v));
      R.known.set(FB.uid, mk(FB.uid, {}));
      await D.onDisconnect(meRef).remove();
      await D.set(meRef, { uid: FB.uid, t: D.serverTimestamp() });
      // "Remove me when I disconnect" is used up when it fires, and the game keeps writing its place after reconnecting
      // (a phone back from the background), so arm it again every time the connection comes back. Without this, a
      // player who lost their connection once stayed on the server for ever after they closed the game.
      R.off.push(D.onValue(D.ref(db, '.info/connected'), (s) => { if (s.val() === true && !R.gone) D.onDisconnect(meRef).remove().catch(() => {}); }));
      for (const [id, v] of Object.entries(cur)) if (id !== FB.uid && !peerFresh(v)) D.remove(D.ref(db, `${base}/peers/${id}`)).catch(() => {}); // tidy up ghosts left before this fix
      R.off.push(D.onChildAdded(peersRef, (s) => { const p = R.known.get(s.key); if (p) { p.presence = s.val() || {}; return; } const n = mk(s.key, s.val()); R.known.set(s.key, n); fire([n], []); }));
      R.off.push(D.onChildChanged(peersRef, (s) => { const p = R.known.get(s.key); if (p) p.presence = s.val() || {}; }));
      R.off.push(D.onChildRemoved(peersRef, (s) => { const p = R.known.get(s.key); if (!p || s.key === FB.uid) return; R.known.delete(s.key); fire([], [p]); }));
      const since = D.push(msgsRef).key; // only what is said from now on (push ids sort by time)
      R.off.push(D.onChildAdded(D.query(msgsRef, D.orderByKey(), D.startAfter(since)), (s) => { const m = s.val() || {}; if (R.handlers.party) R.handlers.party({ data: m.data, by: String(m.by), isMe: String(m.by) === FB.uid }); }));
      R.timer = setInterval(() => fire([], []), 3000); // keep the party list's levels and places fresh
      setTimeout(() => { R.ready = true; fire([], []); }, 0); // after the caller has attached its listeners
      return R;
    },
  };
}


async function initOnline() { const fc = fbConfig(); if (fc) await initFbOnline(fc); }
const canParty = () => !!ONLINE.room;
async function names(ids) {
  const out = {}; const list = [...new Set(ids.filter(Boolean))];
  if (ONLINE.user && list.length) { try { const ps = await ONLINE.user.profiles(list); for (const id of list) out[id] = (ps[id] && ps[id].name) || ''; } catch (err) { /* names stay blank */ } }
  return out;
}

// --- avatars for party members: a real hero of their class, with a name above ---
function makeAvatar(cls, label) {
  const h = makeHero(cls);
  h.g.traverse((o) => { if (o.material) { levelDisp.push(o.material); if (o.isMesh) o.castShadow = true; } });
  world.add(h.g);
  return { g: h.g, u: h.u, x: P.x, z: P.z, tx: P.x, tz: P.z, face: 0, label: addLabel(label, P.x, 2.4, P.z, 'npc') };
}
function dropAvatar(A) { if (!A) return; world.remove(A.g); if (A.label) removeLabel(A.label); }
// Other players' positions arrive a few times a second, and late when the connection hiccups. Rather than chase each
// one and stop (which reads as stutter) or snap on any gap (which reads as teleporting), keep them moving between
// updates at the speed the last two updates showed, for up to a third of a second, and glide onto where they are.
function avatarSample(A, x, z) {
  const now = performance.now();
  if (A.sx === undefined) { A.sx = x; A.sz = z; A.st = now; A.vx = A.vz = 0; return; }
  if (x === A.sx && z === A.sz) { if (now - A.st > 400) { A.vx = A.vz = 0; } return; } // standing still (or no news)
  const el = Math.max(0.05, (now - A.st) / 1000);
  let vx = (x - A.sx) / el, vz = (z - A.sz) / el; const sp = Math.hypot(vx, vz);
  if (sp > 14) { vx *= 14 / sp; vz *= 14 / sp; } // a roll or a long gap: never predict faster than a hero can move
  A.vx = vx; A.vz = vz; A.sx = x; A.sz = z; A.st = now;
}
function moveAvatar(A, dt) {
  const age = Math.min(0.33, (performance.now() - (A.st || 0)) / 1000);
  A.tx = A.sx + A.vx * age; A.tz = A.sz + A.vz * age;
  if (!walkableTown(A.tx, A.tz)) { A.tx = A.sx; A.tz = A.sz; } // never predict them into a wall
  const dx = A.tx - A.x, dz = A.tz - A.z, d = Math.hypot(dx, dz);
  if (d > 14) { A.x = A.tx; A.z = A.tz; } // only a real jump (a portal, a waypoint) snaps
  else { const k = Math.min(1, dt * (d > 3 ? 14 : 10)); A.x += dx * k; A.z += dz * k; }
  const moving = d > 0.05 || Math.hypot(A.vx, A.vz) > 0.3;
  if (moving) { const fx = A.vx || dx, fz = A.vz || dz; if (Math.hypot(fx, fz) > 0.05) A.face = Math.atan2(fx, fz); }
  A.g.position.set(A.x, 0, A.z); A.g.rotation.y += angDiff(A.face, A.g.rotation.y) * Math.min(1, dt * 10);
  A.u.uWalk.value += dt * (moving ? 9 : 0); A.u.uAmp.value = lerp(A.u.uAmp.value, moving ? 0.8 : 0, Math.min(1, dt * 8));
  if (A.label) { A.label.x = A.x; A.label.z = A.z; }
}
// --- parties: a named live room; you see each other in town and in the same seeded rift ---
const partyScene = () => (!LV ? '' : LV.type === 'town' ? (inHome() ? 'home:' + (ONLINE.me || '') : 'town') : RUN && RUN.rift && RUN.rift.code ? `rift:${RUN.rift.code}:${RUN.rift.floor}` : RUN && RUN.coop && RUN.arena ? `pit:${RUN.coop.id}:0` : RUN && RUN.coop ? `dv:${RUN.coop.id}:${RUN.depth}`
  : RUN && RUN.wk ? `solo:${RUN.wk}:${RUN.rift ? RUN.rift.floor : RUN.arena ? 0 : RUN.depth}` : ''); // solo: only shared with players watching you
async function partyJoin(code) {
  if (!canParty()) return;
  code = String(code || '').trim().toLowerCase();
  if (!PARTY_RE.test(code)) { toast('A party code is five letters or digits.', 'var(--bad)'); return; }
  if (!serverFits(code)) { toast(`Your level does not fit ${serverName(code)}.`, 'var(--bad)'); return; }
  await partyLeave(true);
  try {
    const R = await ONLINE.room.join('hd-party-' + code);
    ONLINE.party = R; ONLINE.code = code;
    R.onPeers((ch) => { ONLINE.peers = ch.peers.filter((p) => !p.isMe); for (const p of ch.joined) if (!p.isMe) partyNote(p, 'joined ' + serverName(code)); for (const p of ch.left) if (!p.isMe) partyNote(p, 'left ' + serverName(code)); if (ONLINE.dvWait && !ONLINE.peers.some((p) => p.by === ONLINE.dvWait.by)) dvWaitEnd(`${ONLINE.dvWait.who} left the server.`); if (Panel.kind === 'online' || (Panel.kind === 'delve' && Panel.dv)) renderPanel(); });
    R.on('party', (m) => partyMsg(m));
    toast(`Joined ${serverName(code)}`, '#9fd8ff', true);
    partyPresence(true);
  } catch (err) { toast(err && err.code === 'not_permitted' ? 'Parties are not available on this page.' : err && err.status === 409 ? `${serverName(code)} is full.` : 'Could not join the server. Try again.', 'var(--bad)'); }
  if (Panel.kind === 'online') renderPanel();
}
async function partyLeave(quiet) {
  specStop();
  dvWaitEnd();
  const R = ONLINE.party; ONLINE.party = null; ONLINE.code = ''; ONLINE.peers = []; ONLINE.invite = null;
  for (const A of ONLINE.avatars.values()) dropAvatar(A); ONLINE.avatars.clear();
  if (R) { try { await R.leave(); } catch (err) { /* already gone */ } if (!quiet) toast('You are playing solo.', 'var(--muted)'); }
  hideInvite();
}
async function partyNote(p, what) { if (isBlocked(p.by || (p.presence && p.presence.uid))) return; const nm = await names([p.by || (p.presence && p.presence.uid)]); toast(`${nm[p.by] || nm[p.presence && p.presence.uid] || 'A delver'} ${what}.`, '#9fd8ff'); }
function partyPresence(force) {
  const R = ONLINE.party; if (!R) return;
  const now = performance.now(); if (!force && now - ONLINE.sentT < 150) return; ONLINE.sentT = now;
  R.presence({ uid: ONLINE.me || null, nm: ONLINE.name || '', ca: COOP.arrive || 0, cls: S.cls || 'warrior', lvl: S.level, para: S.para || 0, sc: partyScene(), x: Math.round(P.x * 10) / 10, z: Math.round(P.z * 10) / 10, f: Math.round(P.face * 100) / 100, hp: Math.round((P.hp / ST.maxHp) * 100), wp: S.waypoints.slice(-60), bst: S.best || 1, rt: riftMax(), rift: RUN && RUN.rift ? { fl: RUN.rift.floor, done: !!RUN.rift.done, t: RUN.rift.done ? Math.round(riftTime() * 10) / 10 : null } : null, spec: RUN && RUN.spec ? 1 : 0 }).catch(() => {});
}
function updParty(dt) {
  if (!ONLINE.party) return;
  partyPresence(false);
  const sc = partyScene(), seen = new Set();
  for (const p of ONLINE.peers) {
    const q = p.presence || {}; if (!q.sc || q.sc !== sc || q.spec || typeof q.x !== 'number' || typeof q.z !== 'number') continue; // watchers are not drawn
    if (isBlocked(p.by || q.uid)) continue; // nor anyone you blocked
    seen.add(p.peer);
    let A = ONLINE.avatars.get(p.peer);
    if (!A || A.lv !== LV) { if (A) dropAvatar(A); A = makeAvatar(CLASSES[q.cls] ? q.cls : 'warrior', 'Party member'); A.lv = LV; A.x = q.x; A.z = q.z; A.peer = p.peer; ONLINE.avatars.set(p.peer, A); nameAvatar(A, p); }
    if (A.nm !== q.nm && cleanName(q.nm)) { A.nm = q.nm; ONLINE.names.set(p.peer, q.nm); if (A.label) A.label.el.textContent = q.nm; }
    avatarSample(A, clamp(q.x, 0, 200), clamp(q.z, 0, 200)); moveAvatar(A, dt);
  }
  for (const [k, A] of ONLINE.avatars) if (!seen.has(k)) { dropAvatar(A); ONLINE.avatars.delete(k); }
}
async function nameAvatar(A, p) { const id = p.by || (p.presence && p.presence.uid); const nm = await names([id]); if (A.label && !A.nm) A.label.el.textContent = nm[id] || 'Party member'; }
// --- co-op delves: from the Descend tab, invite players who are in town and have reached that depth ---
// Everyone who answers gets the same floors (from the delve's seed) and, floor by floor, the same foes (see 6g-coop).
const newCoopDelve = () => ({ id: Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4), seed: (Math.floor(Math.random() * 0xfffffffe) + 1) >>> 0 });
const DV_ID = /^[a-z0-9]{4,16}$/;
const peerWps = (q) => (Array.isArray(q.wp) ? q.wp : q.wp && typeof q.wp === 'object' ? Object.values(q.wp) : []).map(Number);
const peerName = (p) => { const q = p.presence || {}; return cleanName(q.nm) || ONLINE.names.get(p.by) || 'A delver'; };
// who can come: anyone in town for the Pit; for a depth, those who have reached it; for a Rift Trial, those who have unlocked its tier
function delveMates(d) { const t = Panel.dvRun ? Panel.dvRun.t : 0; return ONLINE.peers.filter((p) => { const q = p.presence || {}; return q.sc === 'town' && (d === 'pit' || (d === 'rift' ? (+q.rt || 1) >= t : peerWps(q).includes(d))); }); }
function delveInvite(uid, d, cd) {
  const R = ONLINE.party; if (!R || !cd) return;
  R.emit('party', { k: 'dv', to: uid, d: typeof d === 'number' ? d : 0, pit: d === 'pit' ? 1 : 0, rt: d === 'rift' ? cd.t : 0, code: d === 'rift' ? cd.rcode : '', id: cd.id, seed: cd.seed }).then(() => toast('Invite sent.', 'var(--ok)'), () => toast('The invite did not go through.', 'var(--bad)'));
}
// Answering an invite puts you in the party; you wait in town until the one who invited you goes down, then all go together.
function delveAnswer(I) {
  if (!LV || LV.type !== 'town' || RUN) { toast('Head back to town first.', 'var(--bad)'); return; }
  if (!I.pit && !I.rift && !S.waypoints.includes(I.d)) { toast(`You have not reached depth ${I.d} yet.`, 'var(--bad)'); return; }
  if (I.rift && riftMax() < I.rift) { toast(`You have not unlocked tier ${I.rift} yet.`, 'var(--bad)'); return; }
  const R = ONLINE.party; if (R) R.emit('party', { k: 'dvYes', to: I.by, d: I.d, id: I.id }).catch(() => {});
  ONLINE.dvWait = I; dvWaitShow();
}
function dvWaitShow() { const W = ONLINE.dvWait, el = $('#dvWait'); if (!W || !el) return; $('#dvWaitTxt').textContent = W.rift ? `In ${W.who}'s party for a tier ${W.rift} rift. Waiting for ${W.who} to open it…` : W.pit ? `In ${W.who}'s party for the Pit. Waiting for ${W.who} to go in…` : `In ${W.who}'s party for depth ${W.d}. Waiting for ${W.who} to head down…`; el.hidden = false; }
function dvWaitEnd(why) { if (!ONLINE.dvWait) return; ONLINE.dvWait = null; const el = $('#dvWait'); if (el) el.hidden = true; if (why) toast(why, 'var(--muted)', true); }
function dvSend(m) { const R = ONLINE.party; if (R) R.emit('party', m).catch(() => {}); }
// the one who invited: everyone in the party goes down with you when you descend
function delveGo(d, cd, b) { if (cd && Object.keys(Panel.dvJoin || {}).length) dvSend({ k: 'dvGo', id: cd.id, d, b: b || 0 }); }
// a party Pit starts where its least-travelled member would start alone (their deepest depth, less two), as a server rift follows the lowest level
function pitPartyBase() {
  let b = arenaDepthBase();
  for (const p of ONLINE.peers) if ((Panel.dvJoin || {})[p.by]) { const q = p.presence || {}; b = Math.min(b, Math.max(1, (+q.bst || 1) - 2)); }
  return b;
}
function delveCancel() { const cd = Panel.dvRun; if (cd && Object.keys(Panel.dvJoin || {}).length) dvSend({ k: 'dvCancel', id: cd.id }); Panel.dvJoin = {}; }
// one player takes the stairs: the rest of the party on that floor is brought down too
function delveNext(d) { if (RUN && RUN.coop && ONLINE.party) dvSend({ k: 'dvNext', id: RUN.coop.id, d }); }
function delveSeal() { if (RUN && RUN.coop && RUN.rift && ONLINE.party) dvSend({ k: 'dvSeal', id: RUN.coop.id }); } // closing the rift takes the party home
document.addEventListener('click', (ev) => {
  if (!(ev.target && ev.target.id === 'dvWaitLeave')) return;
  const W = ONLINE.dvWait; if (W) dvSend({ k: 'dvNo', to: W.by, id: W.id }); dvWaitEnd('You left the party.');
});
// the party leader (anyone) can send everyone into the same seeded rift; each player chooses to follow
function partyGo(code) {
  const R = ONLINE.party; if (!R) return;
  R.emit('party', { k: 'go', code }).catch((err) => toast(err && err.code === 'not_permitted' ? 'Only people who can use this page can call a rift.' : 'The call did not go through.', 'var(--bad)'));
}
async function partyMsg(m) {
  const d = m && m.data; if (!d || typeof d !== 'object' || m.isMe || isBlocked(m.by)) return;
  const nm = await names([m.by]), who = nm[m.by] || 'A delver';
  if (d.k === 'go') { const c = parseRiftCode(d.code); if (!c) return; ONLINE.invite = { code: c.code, who }; showInvite(); }
  else if (d.k === 'dv' && d.to === ONLINE.me) {
    const pit = !!d.pit, rc = +d.rt ? parseRiftCode(d.code) : null, rift = rc ? rc.tier : 0;
    if (+d.rt && (!rc || rc.tier !== +d.rt || riftMax() < rc.tier)) return; // a rift: you need its tier unlocked
    const dd = pit || rift ? 0 : +d.d; if ((!pit && !rift && (!Number.isInteger(dd) || dd < 1 || !S.waypoints.includes(dd))) || !DV_ID.test(String(d.id)) || !(+d.seed > 0) || !LV || LV.type !== 'town' || RUN) return;
    if (ONLINE.dvWait) return; // already waiting to go down with someone
    const I = ONLINE.invite = { kind: 'dv', pit, rift, rcode: rc ? rc.code : '', d: dd, id: String(d.id), seed: (+d.seed) >>> 0, who, by: m.by }; showInvite();
    setTimeout(() => { if (ONLINE.invite === I) { ONLINE.invite = null; hideInvite(); } }, 60000); // an invite lasts a minute
  }
  else if (d.k === 'dvYes' && d.to === ONLINE.me) {
    const cd = Panel.dvRun;
    if (Panel.kind === 'delve' && cd && cd.id === d.id && !RUN) { Panel.dvJoin = Panel.dvJoin || {}; Panel.dvJoin[m.by] = 1; toast(`${who} joined your party.`, '#9fd8ff', true); renderPanel(); }
    else dvSend({ k: 'dvCancel', id: d.id, to: m.by }); // too late: you have already gone down, or stepped away
  }
  else if (d.k === 'dvNo' && d.to === ONLINE.me && Panel.dvJoin && Panel.dvJoin[m.by]) { delete Panel.dvJoin[m.by]; toast(`${who} left your party.`, 'var(--muted)'); if (Panel.kind === 'delve') renderPanel(); }
  else if (d.k === 'dvGo' && ONLINE.dvWait && ONLINE.dvWait.id === d.id && ONLINE.dvWait.by === m.by) {
    const W = ONLINE.dvWait; dvWaitEnd();
    if (LV && LV.type === 'town' && !RUN) { closePanel(); if (W.rift) { const c = parseRiftCode(W.rcode); if (c) startRift(0, Object.assign(c, { trial: true, partyId: W.id })); } else if (W.pit) startArena({ id: W.id, seed: W.seed }, +d.b || 0); else startDelve(W.d, [], { coop: { id: W.id, seed: W.seed } }); }
  }
  else if (d.k === 'dvCancel' && ONLINE.dvWait && ONLINE.dvWait.id === d.id && ONLINE.dvWait.by === m.by && (!d.to || d.to === ONLINE.me)) dvWaitEnd(`${who} is not going down after all.`);
  else if (d.k === 'dvNext' && RUN && !RUN.spec && RUN.coop && RUN.coop.id === d.id && +d.d === RUN.depth + 1 && LV && LV.type === 'dungeon' && !P.dead) { toast(`${who} found the way down.`, '#9fd8ff', true); nextFloor(true); }
  else if (d.k === 'dvSeal' && RUN && !RUN.spec && RUN.coop && RUN.rift && RUN.rift.done && RUN.coop.id === d.id && LV && LV.type === 'dungeon' && !P.dead) { toast(`${who} closed the rift.`, '#9fd8ff', true); returnToTown(false); }
  else if (d.k === 'done' && typeof d.t === 'number') toast(`${who} sealed the rift in ${fmtClock(d.t)}.`, '#9fd8ff', true);
}
function partyDone(t) { const R = ONLINE.party; if (R) R.emit('party', { k: 'done', t: Math.round(t * 10) / 10 }).catch(() => {}); }
function showInvite() {
  const I = ONLINE.invite, el = $('#invite'); if (!I || !el) return;
  $('#invGo').textContent = I.kind === 'dv' ? 'Join' : 'Join the rift';
  if (I.kind === 'dv') $('#invTxt').textContent = I.rift ? `${I.who} invites you to a tier ${I.rift} Rift Trial (${(parseRiftCode(I.rcode) || { mods: [] }).mods.map((m) => RIFT_MODS[m].n).join(', ')}).` : I.pit ? `${I.who} invites you to the Pit.` : `${I.who} invites you to depth ${I.d} (${biomeOf(I.d).name}).`;
  else { const c = parseRiftCode(I.code); $('#invTxt').textContent = `${I.who} calls the server into a tier ${c ? c.tier : '?'} rift${c && c.tier * 6 + 4 > S.level ? `. It is hard below about level ${c.tier * 6 + 4}; you are level ${S.level}` : ''}.`; }
  el.hidden = false;
}
function hideInvite() { const el = $('#invite'); if (el) el.hidden = true; }
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('#invGo, #invNo'); if (!b) return;
  const I = ONLINE.invite; hideInvite(); ONLINE.invite = null;
  if (b.id === 'invGo' && I && I.kind === 'dv') delveAnswer(I);
  else if (b.id === 'invGo' && I) { const c = parseRiftCode(I.code); if (c && LV.type === 'town') startRift(0, c); else if (c) toast('Head back to town first, then answer the call.', 'var(--bad)'); }
});
// --- the server picker: shown after choosing a save, with live player counts for each server ---
// each server is for a band of levels, so nobody gets carried by far stronger players: [code, name, lowest level, highest level]
const SERVERS = [['srv01', 'Server1', 0, 15], ['srv02', 'Server2', 16, 30], ['srv03', 'Server3', 31, Infinity]], SERVER_MAX = 8;
const serverFits = (code, lvl = S.level) => { const s = SERVERS.find((q) => q[0] === code); return !s || (lvl >= s[2] && lvl <= s[3]); };
const serverLevels = (s) => (s[3] === Infinity ? `Lv ${s[2]}+` : `Lv ${s[2]}-${s[3]}`);
const serverName = (code) => (SERVERS.find((s) => s[0] === code) || [])[1] || String(code).toUpperCase();
const PICK = { on: false, counts: {}, off: [], busy: '', then: null };
function serverPick(then) { // then: what to do once on a server (or at once, where this copy has no online play)
  if (!fbConfig()) { if (then) then(); return; }
  PICK.on = true; PICK.busy = ''; PICK.then = then || null; $('#servers').hidden = false;
  if (ONLINE.ready) serverWatch(); else serverDraw();
}
function serverWatch() { // each server's player list, live, while the picker is open
  if (PICK.on && !PICK.off.length && FB.rtdb) for (const [code] of SERVERS) PICK.off.push(FB.D.onValue(FB.D.ref(FB.rtdb, `rooms/${code}/peers`), (s) => { PICK.counts[code] = s.exists() ? livePeers(s.val()) : 0; serverDraw(); }));
  serverDraw();
}
function serverJoined() { titleNote = ''; const f = PICK.then; PICK.then = null; serverClose(); if (f) f(); }
function serverClose() { PICK.on = false; for (const f of PICK.off) f(); PICK.off = []; $('#servers').hidden = true; }
function serverDraw() {
  if (!PICK.on) return;
  const el = $('#srvList'); if (!el) return;
  if (!ONLINE.ready) { el.innerHTML = `<p class="hint">${ONLINE.failed ? 'The servers could not be reached. Check your connection and try again.' : 'Connecting to the servers…'}</p>`; return; }
  el.innerHTML = SERVERS.map((sv) => {
    const [code, n] = sv, c = PICK.counts[code], mine = ONLINE.code === code && !!ONLINE.party, full = c !== undefined && c >= SERVER_MAX && !mine, fits = serverFits(code);
    const note = !fits ? '' : mine ? 'You are here' : PICK.busy === code ? 'Joining…' : full ? 'Full' : ''; // the count is already in the title
    return `<button class="btn${mine ? '' : ' ghost'} slotb" type="button" data-srv="${code}"${full || !fits || PICK.busy ? ' disabled' : ''}><b>${esc(n)} (${c === undefined ? '…' : Math.min(c, SERVER_MAX)}/${SERVER_MAX})</b><span>${serverLevels(sv) + (note ? ' · ' + note : '')}</span></button>`;
  }).join('');
}
async function serverChoose(code) {
  if (ONLINE.code === code && ONLINE.party) { serverJoined(); return; }
  if (!serverFits(code)) { toast(`${serverName(code)} is for ${serverLevels(SERVERS.find((s) => s[0] === code))}.`, 'var(--bad)'); return; }
  PICK.busy = code; serverDraw();
  await partyJoin(code);
  PICK.busy = '';
  if (ONLINE.party && ONLINE.code === code) serverJoined(); else serverDraw();
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('#servers [data-srv], #srvBack'); if (!b || b.disabled) return;
  if (b.id === 'srvBack') { PICK.then = null; partyLeave(true); serverClose(); backToTitle(); return; }
  serverChoose(b.dataset.srv);
});

// --- away from the game: a hero who has not moved for ten minutes is taken off the server, so idle players do not
// hold its slots. Wall-clock time, so time with the app in the background counts too (checked again on return).
const AFK_MS = 10 * 60 * 1000, STALE_MS = AFK_MS;
const AFK = { t: Date.now(), x: 0, z: 0, busy: false };
function afkCheck() {
  if (!ONLINE.party || !started || AFK.busy) { AFK.t = Date.now(); if (P) { AFK.x = P.x; AFK.z = P.z; } return; }
  if (Math.abs(P.x - AFK.x) > 0.05 || Math.abs(P.z - AFK.z) > 0.05) { AFK.x = P.x; AFK.z = P.z; AFK.t = Date.now(); return; }
  if (Date.now() - AFK.t < AFK_MS) return;
  AFK.busy = true;
  titleNote = 'You were idle for 10 minutes, so you were taken off the server. Choose your hero to play again.';
  Promise.resolve(partyLeave(true)).catch(() => {}).then(() => { backToTitle(); AFK.busy = false; AFK.t = Date.now(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) afkCheck(); }); // straight away on coming back
// A player whose game stopped answering more than ten minutes ago (a phone that went to sleep) does not count
// toward a server's places.
const peerFresh = (q) => !(q && typeof q.t === 'number' && Date.now() + (FB.skew || 0) - q.t > STALE_MS);
const livePeers = (v) => Object.values(v || {}).filter(peerFresh).length;
function onlineTick(dt) { afkCheck(); updSpectate(dt); serverOutgrown(dt); if (!ONLINE.ready) return; updParty(dt); coopTick(dt); }
// levelled past your server's band: once back in town you leave it and return to the main menu to pick the next one
// Outgrowing your server's levels moves you to the one that fits, but only once you are standing in town with the
// run over (never mid-delve, mid-load or with a menu open), after a few quiet seconds, and in place: no trip back to
// the title screen. Only if that server cannot be joined (full, or offline) do you go back to pick one.
let outgrownT = 0, outgrownBusy = false;
function serverOutgrown(dt) {
  if (outgrownBusy || !ONLINE.party || serverFits(ONLINE.code) || !LV || LV.type !== 'town' || RUN || !levelReady || P.dead || !started || isPaused()) { outgrownT = 0; return; }
  outgrownT += dt; if (outgrownT < 3) return;
  outgrownT = 0;
  const from = serverName(ONLINE.code), to = SERVERS.find((q) => serverFits(q[0]));
  if (!to) return;
  outgrownBusy = true;
  toast(`You reached level ${S.level} and outgrew ${from}. Moving you to ${to[1]}...`, '#9fd8ff', true);
  partyJoin(to[0]).catch(() => {}).finally(() => {
    outgrownBusy = false;
    if (ONLINE.party && ONLINE.code === to[0]) return;
    titleNote = `You reached level ${S.level}, so you have outgrown ${from}, and ${to[1]} could not be joined. Choose your hero to pick a server.`;
    partyLeave(true); backToTitle();
  });
}

// --- your name: set from the in-game menu at any time; other players see the change straight away ---
function nameBox() { // drawn into the in-game menu (#mNameBox)
  const el = $('#mNameBox'); if (!el) return;
  if (!ONLINE.ready) { el.innerHTML = `<div class="nm-h">Your name</div><p class="hint">${ONLINE.failed ? 'The servers could not be reached, so names are off for now.' : 'Connecting…'}</p>`; return; }
  el.innerHTML = `<label class="nm-h" for="mName">Your name</label>
    <div class="nm-row"><input id="mName" class="txt-in" maxlength="16" value="${esc(ONLINE.typed || ONLINE.name)}" placeholder="2 to 16 letters" autocomplete="off" spellcheck="false"><button class="btn ghost" type="button" id="mNameSave">Save</button></div>
    <p class="hint" id="mNameMsg" role="status">${ONLINE.msg ? esc(ONLINE.msg) : ''}</p>
    <button class="btn ghost sm del-data" type="button" id="mDelData">${ONLINE.delAsk ? 'Tap again to delete for good' : 'Delete my online data'}</button>`;
}
// --- deleting your online data (App Store rule 5.1.1): your name, your place on a server, and the anonymous account
// itself. Your heroes are saved only on this device (erase a slot from the title screen to remove one). Afterwards
// the game signs in again with a brand-new, empty account, so online play keeps working. ---
async function deleteMyData() {
  if (!ONLINE.ready || !FB.auth) return;
  await partyLeave(true);
  let ok = true;
  try { await FB.F.deleteDoc(FB.F.doc(FB.fs, 'players', FB.uid)); } catch (err) { ok = false; }
  try { if (FB.auth.currentUser) await FB.Au.deleteUser(FB.auth.currentUser); } catch (err) { try { await FB.Au.signOut(FB.auth); } catch (e2) { /* already gone */ } }
  ONLINE.names.clear(); ONLINE.name = ''; ONLINE.typed = '';
  try { const u = (await FB.Au.signInAnonymously(FB.auth)).user; FB.uid = u.uid; ONLINE.me = u.uid; }
  catch (err) { ONLINE.ready = false; ONLINE.failed = true; document.body.classList.remove('online'); }
  ONLINE.msg = ok ? 'Your online data was deleted.' : 'Some data could not be deleted. Check your connection and try again.';
  toast(ONLINE.msg, ok ? 'var(--ok)' : 'var(--bad)');
  nameBox();
}
async function nameSave() {
  const inp = $('#mName'); if (!inp) return;
  ONLINE.typed = inp.value.trim(); ONLINE.msg = '';
  if (ONLINE.typed === ONLINE.name) { ONLINE.typed = ''; nameBox(); return; }
  const b = $('#mNameSave'); if (b) b.disabled = true;
  try { const n = await fbRename(ONLINE.typed); ONLINE.typed = ''; partyPresence(true); toast('Other players will see you as ' + n + '.', 'var(--ok)'); }
  catch (err) { ONLINE.msg = err.status === 451 ? 'That name is not allowed. Please pick another.' : err.status === 422 ? 'That name cannot be used. Try 2 to 16 letters or numbers.' : 'The server could not be reached. Try again in a moment.'; }
  nameBox();
  if (Panel.kind === 'online') renderPanel();
}
document.addEventListener('click', (ev) => {
  if (ev.target && ev.target.id === 'mNameSave') nameSave();
  if (ev.target && ev.target.id === 'mDelData') { // two taps: a second within four seconds deletes
    if (!ONLINE.delAsk) { ONLINE.delAsk = true; nameBox(); setTimeout(() => { if (ONLINE.delAsk) { ONLINE.delAsk = false; nameBox(); } }, 4000); return; }
    ONLINE.delAsk = false; ev.target.disabled = true; ev.target.textContent = 'Deleting…'; deleteMyData();
  }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target && ev.target.id === 'mName') { ev.preventDefault(); nameSave(); } });
document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'mName') ONLINE.typed = ev.target.value; });
// --- the Online panel: the server and who is on it ---
async function onlineHtml() {
  if (!ONLINE.ready) return '<p class="hint">Could not reach the game servers, so online play is off for now. Check your connection and open this panel again. Single-player is unaffected.</p>';
  const P2 = ONLINE.party;
  if (!P2) return `<p class="hint" style="margin:0 0 12px">You are not on a server. Join one of the three servers (up to ${SERVER_MAX} players each) to see other players in the village and fight the same monsters together in rifts.</p>
    <div class="acts"><button class="btn" type="button" data-act="srvPick">Choose a server</button></div>`;
  const ids = ONLINE.peers.map((p) => p.by || (p.presence && p.presence.uid)); const nm = await names(ids);
  const list = ONLINE.peers.filter((p) => !isBlocked(p.by || (p.presence && p.presence.uid))).map((p) => { const q = p.presence || {}, id = p.by || q.uid; return `<li><span class="who">${esc(nm[id] || 'A delver')}<small>${esc(CLASSES[q.cls] ? CLASSES[q.cls].n : '')}${q.lvl ? ` · level ${+q.lvl}` : ''} · ${q.sc === 'town' ? 'in the village' : String(q.sc || '').startsWith('home') ? 'at home' : String(q.sc || '').startsWith('dv:') ? `delving, depth ${String(q.sc).split(':')[2]}` : String(q.sc || '').startsWith('rift') ? `in a rift, floor ${q.rift ? +q.rift.fl : '?'}${q.rift && q.rift.done ? ', sealed' : ''}` : 'delving'}</small></span><span class="pl-acts"><button class="btn ghost sm" type="button" data-act="plReport" data-k="${esc(id)}" data-n="${esc(nm[id] || '')}">Report</button><button class="btn ghost sm" type="button" data-act="plBlock" data-k="${esc(id)}" data-n="${esc(nm[id] || '')}">Block</button></span></li>`; }).join('');
  const bl = Object.entries(blocked()), blHtml = bl.length ? `<h3 class="pl-h">Blocked players</h3><ol class="board">${bl.map(([id, n]) => `<li><span class="who">${esc(cleanName(n) || 'A delver')}<small>You will not see or hear from them</small></span><span class="pl-acts"><button class="btn ghost sm" type="button" data-act="plUnblock" data-k="${esc(id)}">Unblock</button></span></li>`).join('')}</ol>` : '';
  // A rift the whole party can survive: its tier follows the lowest level present (and what the caller has
  // unlocked), on fresh floors nobody has seen.
  const low = Math.min(S.level, ...ONLINE.peers.map((p) => +(p.presence && p.presence.lvl) || 1));
  const tier = clamp(Math.floor((low - 4) / 6), 1, riftMax());
  if (!ONLINE.pick || ONLINE.pick.tier !== tier) { const keys = Object.keys(RIFT_MODS), mods = []; while (mods.length < (tier >= 10 ? 3 : tier >= 4 ? 2 : 1)) { const m = pick(keys); if (!mods.includes(m)) mods.push(m); } ONLINE.pick = { tier, code: riftCode(tier, mods, (Math.floor(Math.random() * 0xfffffffe) + 1) >>> 0) }; }
  const code = RUN && RUN.rift && RUN.rift.code ? RUN.rift.code : ONLINE.pick.code;
  return `<div class="purse-row"><span><b>${esc(serverName(ONLINE.code))}</b> (${ONLINE.peers.length + 1}/${SERVER_MAX})</span><span>${ONLINE.peers.length} other${ONLINE.peers.length === 1 ? '' : 's'} here</span></div>
    <ol class="board">${list || '<li><span class="who">Nobody else is here yet<small>Other players appear here when they join this server</small></span></li>'}</ol>${blHtml}
    <p class="hint" style="margin:10px 0 0">The server rift is set for the lowest level here (level ${low}). Tier ${tier} is hard below about level ${tier * 6 + 4}.</p>
    <div class="acts" style="margin-top:12px"><button class="btn" type="button" data-act="ptGo" data-k="${esc(code)}"${LV.type === 'town' ? '' : ' disabled'}>Call everyone into a tier ${parseRiftCode(code).tier} rift</button>${ONLINE.invite && ONLINE.invite.code ? `<button class="btn" type="button" data-act="ptAnswer">Answer ${esc(ONLINE.invite.who)}’s call</button>` : ''}<button class="btn ghost" type="button" data-act="srvPick">Change server</button></div>`;
}

function onlineAct(d) {
  switch (d.act) {
    case 'srvPick': closePanel(); serverPick(); return true;
    case 'plReport': { const k = d.k, n = d.n; if (Panel.confirmRep !== k) { Panel.confirmRep = k; toast(`Tap Report again to report ${cleanName(n) || 'this player'}.`, 'var(--muted)'); setTimeout(() => { if (Panel.confirmRep === k) Panel.confirmRep = null; }, 4000); return true; } Panel.confirmRep = null; reportPlayer(k, n).then(() => { if (Panel.kind === 'online') renderPanel(); }); return true; }
    case 'plBlock': blockPlayer(d.k, d.n); toast(`${cleanName(d.n) || 'That player'} is blocked.`, 'var(--muted)'); renderPanel(); return true;
    case 'plUnblock': unblockPlayer(d.k); renderPanel(); return true;
    case 'ptGo': { const c = parseRiftCode(d.k); if (c && LV.type === 'town') { partyGo(c.code); ONLINE.pick = null; closePanel(); startRift(0, c); } return true; }
    case 'ptAnswer': { const I = ONLINE.invite; ONLINE.invite = null; hideInvite(); const c = I && parseRiftCode(I.code); if (c && LV.type === 'town') { closePanel(); startRift(0, c); } return true; }
    default: return false;
  }
}

// ---- spectating (no longer offered: it was opened from the server leaderboard, which is gone; kept so a game
// that is mid-watch when it updates still stops cleanly). Watching a player, wherever they are on the server.
// In the same place as you, the camera simply follows them. Anywhere else (a delve, a rift, the Pit), and while you
// are in town, your game builds their floor from its seed and joins it as an unseen watcher: their game sends the
// foes as it does for a party (6g-coop), but a watcher is never a target, gains nothing and changes nothing in the
// save. Move, attack, roll or use anything to stop. ----
const SPEC = { peer: null, nm: '', remote: false, sc: '', home: null, t: 0 };
const specAvatar = () => (SPEC.peer && ONLINE.avatars.get(SPEC.peer)) || null;
function viewX() { const A = specAvatar(); return A ? A.x : P.x; }
function viewZ() { const A = specAvatar(); return A ? A.z : P.z; }
function specHide() { P.mesh.visible = false; if (typeof viewmodel !== 'undefined') viewmodel.g.visible = false; }
function specNote() { const n = $('#specNote'); n.textContent = 'Move to stop'; n.hidden = false; }
function specStop(why) {
  if (!SPEC.peer) return;
  const remote = SPEC.remote, home = SPEC.home;
  Object.assign(SPEC, { peer: null, nm: '', remote: false, sc: '', home: null });
  $('#specNote').hidden = true;
  if (remote) { // back to where you stood in town
    RUN = null; loadTown(); P.mesh.visible = true;
    if (home) { P.x = home.x; P.z = home.z; placePlayerMesh(); snapCamera(); }
    partyPresence(true);
  }
  if (why) toast(why, '#9fd8ff');
}
function specRemote(p) { // build the floor they are on and join it as a watcher
  const q = p.presence || {}, w = q.wv;
  if (!w || !(+w.d >= 1)) return false;
  if (!SPEC.remote) SPEC.home = { x: P.x, z: P.z };
  releaseLock(); closePanel();
  RUN = { spec: true, depth: +w.d, start: +w.st || +w.d, buffs: {}, phoenixUsed: false, gold: 0, items: 0, floors: 1, fresh: true, t0: performance.now(), kills: 0, taken: 0,
    wk: String(w.wk || ''), seed: (+w.s || 0) >>> 0, mode: w.m || undefined, coop: w.co ? { id: String(w.co.id), seed: +w.co.seed >>> 0 } : null };
  if (w.rift) RUN.rift = { tier: +w.rift.tier || 1, mods: Array.isArray(w.rift.mods) ? w.rift.mods.filter((m) => RIFT_MODS[m]) : [], floor: +w.rift.floor || 1, seed: +w.rift.seed || 0, code: w.rift.code || null, t0: performance.now(), par: riftPar(+w.rift.tier || 1) };
  if (w.ar) RUN.arena = { wave: +w.ar.wave || 0, rest: 99, base: +w.ar.base || 1, exit: null, wait: 1e9 };
  SPEC.remote = true; SPEC.sc = q.sc;
  loadDungeon(RUN.depth); specHide();
  partyPresence(true);
  return true;
}
function updSpectate(dt) {
  if (!SPEC.peer) return;
  SPEC.t -= dt;
  const p = ONLINE.peers.find((q) => q.peer === SPEC.peer), q = (p && p.presence) || {};
  if (!ONLINE.party || !p || !started) { specStop(p || !ONLINE.party ? '' : `${SPEC.nm} left the server.`); return; }
  if (SPEC.t <= 0 && (Math.hypot(P.mx || 0, P.mz || 0) > 0.1 || P.swingT > 0 || P.dodgeT > 0)) { specStop(); return; }
  if (SPEC.remote) {
    if (q.sc === SPEC.sc) return;
    if (q.sc === 'town' || !q.wv) { specStop(`${SPEC.nm} went back to town.`); return; }
    specRemote(p); SPEC.t = Math.max(SPEC.t, 1); // they went on to another floor: follow them
    return;
  }
  if (P.dead) { specStop(); return; }
  if (q.sc !== partyScene()) { // they left: follow them down if you are in town
    if (LV.type === 'town' && q.wv && specRemote(p)) { SPEC.t = 1; return; }
    specStop(`${SPEC.nm} left the area.`); return;
  }
  if (!specAvatar() && SPEC.t < -3) specStop();
}
