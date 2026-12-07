// ================= online play: parties with friends =================
// Runs on Firebase. Each browser signs in anonymously and keeps its id; a display name lives in Firestore
// (players/{uid}); parties are live rooms in the Realtime Database (rooms/{code}/peers and rooms/{code}/msgs).
// The web config comes from <meta name="delve-firebase"> in src/head.html; firebase/*.rules guard the data.
// window.DELVE_OFFLINE = true (set before the game starts) keeps it offline: the smoke test uses it.
// With no config, or no connection, the game stays single-player. Everything another player sends is untrusted data.
const ONLINE = { ready: false, user: null, room: null, me: null, party: null, code: '', peers: [], avatars: new Map(), invite: null, sentT: 0, name: '', names: new Map(), msg: '', typed: '' };
const PARTY_RE = /^[a-z0-9]{5}$/;

const FB = { uid: null, F: null, D: null, fs: null, rtdb: null };
const FB_SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
const fbConfig = () => { if (window.DELVE_OFFLINE) return null; const m = document.querySelector('meta[name="delve-firebase"]'); try { const c = JSON.parse((m && m.content) || 'null'); return c && c.apiKey && c.projectId ? c : null; } catch (err) { return null; } };
async function initFbOnline(cfg) {
  try {
    const [A, Au, F, D] = await Promise.all(['app', 'auth', 'firestore', 'database'].map((m) => import(FB_SDK + 'firebase-' + m + '.js')));
    const app = A.initializeApp(cfg), auth = Au.getAuth(app);
    const user = auth.currentUser || (await new Promise((ok) => { const off = Au.onAuthStateChanged(auth, (u) => { off(); ok(u); }); })) || (await Au.signInAnonymously(auth)).user;
    Object.assign(FB, { uid: user.uid, F, D, fs: F.getFirestore(app), rtdb: cfg.databaseURL ? D.getDatabase(app) : null });
  } catch (err) { console.warn('Online play is off: Firebase could not start.', err); return; }
  try { const s = await FB.F.getDoc(FB.F.doc(FB.fs, 'players', FB.uid)); ONLINE.name = s.exists() ? String(s.data().name || '') : ''; ONLINE.names.set(FB.uid, ONLINE.name); } catch (err) { /* the name can be set again in the Online panel */ }
  Object.assign(ONLINE, { user: fbUser, room: FB.rtdb ? fbRoom() : null, me: FB.uid, ready: !!FB.rtdb });
  document.body.classList.toggle('online', ONLINE.ready);
  if (Panel.kind === 'online') renderPanel();
}
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]{0,14}[\p{L}\p{N}]$/u;
async function fbRename(name) {
  name = String(name || '').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) { const e = new Error('bad name'); e.status = 422; throw e; }
  await FB.F.setDoc(FB.F.doc(FB.fs, 'players', FB.uid), { name });
  ONLINE.name = name; ONLINE.names.set(FB.uid, name); return name;
}
const fbUser = {
  async id() { return FB.uid; },
  async profiles(ids) {
    const miss = ids.filter((i) => i && !ONLINE.names.has(i));
    await Promise.all(miss.map(async (i) => { try { const s = await FB.F.getDoc(FB.F.doc(FB.fs, 'players', i)); ONLINE.names.set(i, s.exists() ? String(s.data().name || '') : ''); } catch (err) { /* stays blank */ } }));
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
      if (Object.keys(cur).filter((k) => k !== FB.uid).length >= 8) { const e = new Error('full'); e.status = 409; throw e; }
      const mk = (id, v) => ({ peer: id, by: id, isMe: id === FB.uid, presence: v || {} });
      const R = { known: new Map(), peersCb: null, handlers: {}, off: [], last: '', lastT: 0, gone: false, ready: false, timer: 0,
        onPeers(cb) { R.peersCb = cb; }, on(ev, cb) { R.handlers[ev] = cb; },
        presence(p) { // sent only when something changed, and at least every few seconds so the room knows you are there
          if (R.gone) return Promise.resolve();
          const s = JSON.stringify(p), t = performance.now(); if (s === R.last && t - R.lastT < 4000) return Promise.resolve();
          R.last = s; R.lastT = t; return D.set(meRef, Object.assign(JSON.parse(s), { t: D.serverTimestamp() }));
        },
        emit(ev, data) { return D.set(D.push(msgsRef), { by: FB.uid, data: data == null ? null : JSON.parse(JSON.stringify(data)), t: D.serverTimestamp() }); },
        async leave() { R.gone = true; clearInterval(R.timer); R.off.forEach((f) => f()); try { await D.onDisconnect(meRef).cancel(); await D.remove(meRef); } catch (err) { /* the database drops us when the tab goes */ } } };
      const fire = (joined, left) => { if (R.ready && R.peersCb && !R.gone) R.peersCb({ peers: [...R.known.values()], joined, left }); };
      for (const [id, v] of Object.entries(cur)) R.known.set(id, mk(id, v));
      R.known.set(FB.uid, mk(FB.uid, {}));
      await D.onDisconnect(meRef).remove();
      await D.set(meRef, { uid: FB.uid, t: D.serverTimestamp() });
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
function moveAvatar(A, dt) {
  const dx = A.tx - A.x, dz = A.tz - A.z, d = Math.hypot(dx, dz);
  if (d > 6) { A.x = A.tx; A.z = A.tz; } else { const k = Math.min(1, dt * 10); A.x += dx * k; A.z += dz * k; }
  if (d > 0.05) A.face = Math.atan2(dx, dz);
  A.g.position.set(A.x, 0, A.z); A.g.rotation.y += angDiff(A.face, A.g.rotation.y) * Math.min(1, dt * 10);
  A.u.uWalk.value += dt * (d > 0.05 ? 9 : 0); A.u.uAmp.value = lerp(A.u.uAmp.value, d > 0.05 ? 0.8 : 0, Math.min(1, dt * 8));
  if (A.label) { A.label.x = A.x; A.label.z = A.z; }
}
// --- parties: a named live room; you see each other in town and in the same seeded rift ---
const partyScene = () => (!LV ? '' : LV.type === 'town' ? 'town' : RUN && RUN.rift && (RUN.rift.code || RUN.rift.weekly) ? `rift:${RUN.rift.code || weekKey()}:${RUN.rift.floor}` : '');
async function partyJoin(code) {
  if (!canParty()) return;
  code = String(code || '').trim().toLowerCase();
  if (!PARTY_RE.test(code)) { toast('A party code is five letters or digits.', 'var(--bad)'); return; }
  await partyLeave(true);
  try {
    const R = await ONLINE.room.join('hd-party-' + code);
    ONLINE.party = R; ONLINE.code = code;
    R.onPeers((ch) => { ONLINE.peers = ch.peers.filter((p) => !p.isMe); for (const p of ch.joined) if (!p.isMe) partyNote(p, 'joined the party'); for (const p of ch.left) if (!p.isMe) partyNote(p, 'left the party'); if (Panel.kind === 'online') renderPanel(); });
    R.on('party', (m) => partyMsg(m));
    toast(`In party ${code.toUpperCase()}`, '#9fd8ff', true);
    partyPresence(true);
  } catch (err) { toast(err && err.code === 'not_permitted' ? 'Parties are not available on this page.' : err && err.status === 409 ? 'That party is full.' : 'Could not join the party. Try again.', 'var(--bad)'); }
  if (Panel.kind === 'online') renderPanel();
}
async function partyLeave(quiet) {
  const R = ONLINE.party; ONLINE.party = null; ONLINE.code = ''; ONLINE.peers = []; ONLINE.invite = null;
  for (const A of ONLINE.avatars.values()) dropAvatar(A); ONLINE.avatars.clear();
  if (R) { try { await R.leave(); } catch (err) { /* already gone */ } if (!quiet) toast('Left the party.', 'var(--muted)'); }
  hideInvite();
}
async function partyNote(p, what) { const nm = await names([p.by || (p.presence && p.presence.uid)]); toast(`${nm[p.by] || nm[p.presence && p.presence.uid] || 'A delver'} ${what}.`, '#9fd8ff'); }
function partyPresence(force) {
  const R = ONLINE.party; if (!R) return;
  const now = performance.now(); if (!force && now - ONLINE.sentT < 150) return; ONLINE.sentT = now;
  R.presence({ uid: ONLINE.me || null, ca: COOP.arrive || 0, cls: S.cls || 'warrior', lvl: S.level, para: S.para || 0, sc: partyScene(), x: Math.round(P.x * 10) / 10, z: Math.round(P.z * 10) / 10, f: Math.round(P.face * 100) / 100, hp: Math.round((P.hp / ST.maxHp) * 100), rift: RUN && RUN.rift ? { fl: RUN.rift.floor, done: !!RUN.rift.done, t: RUN.rift.done ? Math.round(riftTime() * 10) / 10 : null } : null }).catch(() => {});
}
function updParty(dt) {
  if (!ONLINE.party) return;
  partyPresence(false);
  const sc = partyScene(), seen = new Set();
  for (const p of ONLINE.peers) {
    const q = p.presence || {}; if (!q.sc || q.sc !== sc || typeof q.x !== 'number' || typeof q.z !== 'number') continue;
    seen.add(p.peer);
    let A = ONLINE.avatars.get(p.peer);
    if (!A || A.lv !== LV) { if (A) dropAvatar(A); A = makeAvatar(CLASSES[q.cls] ? q.cls : 'warrior', 'Party member'); A.lv = LV; A.x = q.x; A.z = q.z; A.peer = p.peer; ONLINE.avatars.set(p.peer, A); nameAvatar(A, p); }
    A.tx = clamp(q.x, 0, 200); A.tz = clamp(q.z, 0, 200); moveAvatar(A, dt);
  }
  for (const [k, A] of ONLINE.avatars) if (!seen.has(k)) { dropAvatar(A); ONLINE.avatars.delete(k); }
}
async function nameAvatar(A, p) { const id = p.by || (p.presence && p.presence.uid); const nm = await names([id]); if (A.label) A.label.el.textContent = nm[id] || 'Party member'; }
// the party leader (anyone) can send everyone into the same seeded rift; each player chooses to follow
function partyGo(code) {
  const R = ONLINE.party; if (!R) return;
  R.emit('party', { k: 'go', code }).catch((err) => toast(err && err.code === 'not_permitted' ? 'Only people who can use this page can call a rift.' : 'The call did not go through.', 'var(--bad)'));
}
async function partyMsg(m) {
  const d = m && m.data; if (!d || typeof d !== 'object' || m.isMe) return;
  const nm = await names([m.by]), who = nm[m.by] || 'A party member';
  if (d.k === 'go') { const c = parseRiftCode(d.code); if (!c) return; ONLINE.invite = { code: c.code, who }; showInvite(); }
  else if (d.k === 'done' && typeof d.t === 'number') toast(`${who} sealed the rift in ${fmtClock(d.t)}.`, '#9fd8ff', true);
}
function partyDone(t) { const R = ONLINE.party; if (R) R.emit('party', { k: 'done', t: Math.round(t * 10) / 10 }).catch(() => {}); }
function showInvite() {
  const I = ONLINE.invite, el = $('#invite'); if (!I || !el) return;
  { const c = parseRiftCode(I.code); $('#invTxt').textContent = `${I.who} calls the party into a tier ${c ? c.tier : '?'} rift${c && c.tier * 6 + 4 > S.level ? `. It is hard below about level ${c.tier * 6 + 4}; you are level ${S.level}` : ''}.`; }
  el.hidden = false;
}
function hideInvite() { const el = $('#invite'); if (el) el.hidden = true; }
document.addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('#invGo, #invNo'); if (!b) return;
  const I = ONLINE.invite; hideInvite(); ONLINE.invite = null;
  if (b.id === 'invGo' && I) { const c = parseRiftCode(I.code); if (c && LV.type === 'town') startRift(0, false, c); else if (c) toast('Head back to town first, then answer the call from the party panel.', 'var(--bad)'); }
});
function newPartyCode() { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < 5; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }

function onlineTick(dt) { if (!ONLINE.ready) return; updParty(dt); coopTick(dt); }

// --- the Online panel: your name, then the party ---
function nameRow() {
  return `<div class="row" style="margin-bottom:12px"><div><div class="t">Your name<small>shown to your party · no account or email; this browser is remembered</small></div><div class="d" id="olMsg" role="status">${ONLINE.msg ? esc(ONLINE.msg) : ONLINE.name ? '' : 'Pick a name so friends know who you are.'}</div></div>
    <div class="acts"><input id="olName" class="lo-name" maxlength="16" value="${esc(ONLINE.typed || ONLINE.name)}" placeholder="2 to 16 letters" aria-label="Your name" style="max-width:190px"><button class="btn ghost" type="button" data-act="olName">Save</button></div></div>`;
}
async function nameSave() { // the panel redraws around this, so what happened is kept in ONLINE.msg, not written into the page
  const inp = $('#olName'); if (!inp) return;
  ONLINE.typed = inp.value.trim(); ONLINE.msg = '';
  try { const n = await fbRename(ONLINE.typed); ONLINE.typed = ''; toast('Your party will see you as ' + n + '.', 'var(--ok)'); }
  catch (err) { ONLINE.msg = err.status === 422 ? 'That name cannot be used. Try 2 to 16 letters or numbers.' : 'The server could not be reached. Try again in a moment.'; }
  if (Panel.kind === 'online') renderPanel();
}
async function onlineHtml() {
  if (!ONLINE.ready) return '<p class="hint">Could not reach the game server, so parties are off for now. Check your connection and open this panel again. Single-player is unaffected.</p>';
  const P2 = ONLINE.party;
  if (!P2) return nameRow() + `<p class="hint" style="margin:0 0 12px">Start a party and share its code, or type a friend’s. You will see each other walking the village, and inside the same seeded rift you can race side by side. Each of you fights your own foes.</p>
    <div class="acts"><button class="btn" type="button" data-act="ptNew">Start a party</button><input id="ptCode" class="lo-name" maxlength="5" placeholder="code" aria-label="Party code" style="max-width:120px;text-transform:uppercase"><button class="btn ghost" type="button" data-act="ptJoin">Join</button></div>`;
  const ids = ONLINE.peers.map((p) => p.by || (p.presence && p.presence.uid)); const nm = await names(ids);
  const list = ONLINE.peers.map((p) => { const q = p.presence || {}, id = p.by || q.uid; return `<li><span class="who">${esc(nm[id] || 'A delver')}<small>${esc(CLASSES[q.cls] ? CLASSES[q.cls].n : '')}${q.lvl ? ` · level ${+q.lvl}` : ''} · ${q.sc === 'town' ? 'in the village' : String(q.sc || '').startsWith('rift') ? `in a rift, floor ${q.rift ? +q.rift.fl : '?'}${q.rift && q.rift.done ? ', sealed' : ''}` : 'delving'}</small></span>${typeof q.hp === 'number' ? `<b>${clamp(+q.hp, 0, 100)}%</b>` : ''}</li>`; }).join('');
  // A rift the whole party can survive: its tier follows the lowest level present (and what the caller has
  // unlocked), on fresh floors nobody has seen. The Daily Rift stays on offer for parties that want that race.
  const low = Math.min(S.level, ...ONLINE.peers.map((p) => +(p.presence && p.presence.lvl) || 1));
  const tier = clamp(Math.floor((low - 4) / 6), 1, riftMax());
  if (!ONLINE.pick || ONLINE.pick.tier !== tier) { const keys = Object.keys(RIFT_MODS), mods = []; while (mods.length < (tier >= 10 ? 3 : tier >= 4 ? 2 : 1)) { const m = pick(keys); if (!mods.includes(m)) mods.push(m); } ONLINE.pick = { tier, code: riftCode(tier, mods, (Math.floor(Math.random() * 0xfffffffe) + 1) >>> 0) }; }
  const code = RUN && RUN.rift && RUN.rift.code ? RUN.rift.code : ONLINE.pick.code, daily = dailyCode(), dT = parseRiftCode(daily).tier;
  return nameRow() + `<div class="purse-row"><span>Party <b>${esc(ONLINE.code.toUpperCase())}</b></span><span>${ONLINE.peers.length} other${ONLINE.peers.length === 1 ? '' : 's'} here</span></div>
    <ol class="board">${list || '<li><span class="who">Waiting for friends<small>Send them the code above</small></span></li>'}</ol>
    <p class="hint" style="margin:10px 0 0">The party rift is set for the lowest level here (level ${low}). Tier ${dT} is hard below about level ${dT * 6 + 4}.</p>
    <div class="acts" style="margin-top:12px"><button class="btn" type="button" data-act="ptGo" data-k="${esc(code)}"${LV.type === 'town' ? '' : ' disabled'}>Call everyone into a tier ${parseRiftCode(code).tier} rift</button>${daily !== code ? `<button class="btn ghost" type="button" data-act="ptGo" data-k="${esc(daily)}"${LV.type === 'town' ? '' : ' disabled'}>Call the Daily Rift (tier ${dT})</button>` : ''}${ONLINE.invite ? `<button class="btn" type="button" data-act="ptAnswer">Answer ${esc(ONLINE.invite.who)}’s call</button>` : ''}<button class="btn ghost" type="button" data-act="ptLeave">Leave party</button></div>`;
}

function onlineAct(d) {
  switch (d.act) {
    case 'olName': nameSave(); return true;
    case 'ptNew': partyJoin(newPartyCode()); return true;
    case 'ptJoin': { const v = $('#ptCode'); partyJoin(v ? v.value : ''); return true; }
    case 'ptLeave': partyLeave(false); return true;
    case 'ptGo': { const c = parseRiftCode(d.k); if (c && LV.type === 'town') { partyGo(c.code); ONLINE.pick = null; closePanel(); startRift(0, false, c); } return true; }
    case 'ptAnswer': { const I = ONLINE.invite; ONLINE.invite = null; hideInvite(); const c = I && parseRiftCode(I.code); if (c && LV.type === 'town') { closePanel(); startRift(0, false, c); } return true; }
    default: return false;
  }
}
