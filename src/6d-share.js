// ================= sharing: frame capture and run card =================
function captureFrame() { Post.render(); try { return renderer.domElement.toDataURL('image/png'); } catch (err) { return null; } }
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
function wrapText(ctx, text, x, y, maxW, lh) {
  const words = text.split(' '); let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y); line = w; y += lh; } else line = t; }
  if (line) ctx.fillText(line, x, y); return y + lh;
}
// a portrait: the camera steps round in front of the hero for one frame, then goes back where it was
function heroPortrait() {
  const pos = camera.position.clone(), q = camera.quaternion.clone(), fov = camera.fov, vis = P.mesh.visible;
  const a = P.face + 0.5;
  camera.position.set(P.x + Math.sin(a) * 3.3, 1.75, P.z + Math.cos(a) * 3.3); camera.lookAt(P.x, 1.0, P.z);
  camera.fov = 38; camera.updateProjectionMatrix(); P.mesh.visible = true; if (viewmodel.g) viewmodel.g.visible = false;
  const url = captureFrame();
  camera.position.copy(pos); camera.quaternion.copy(q); camera.fov = fov; camera.updateProjectionMatrix(); P.mesh.visible = vis;
  return url;
}
async function makeRunCard() {
  const shot = await loadImg(heroPortrait());
  const C = clsOf(), W = 1200, H = 630, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'), col = '#' + C.col.toString(16).padStart(6, '0');
  const bg = x.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#15131c'); bg.addColorStop(1, '#0c0b10'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  if (shot) { // square crop from the middle of the current view
    const s = Math.min(shot.width, shot.height); x.drawImage(shot, (shot.width - s) / 2, (shot.height - s) / 2, s, s, 0, 0, H, H);
    const fade = x.createLinearGradient(H - 160, 0, H, 0); fade.addColorStop(0, 'rgba(12,11,16,0)'); fade.addColorStop(1, 'rgba(12,11,16,1)'); x.fillStyle = fade; x.fillRect(H - 160, 0, 160, H);
  }
  x.fillStyle = col; x.fillRect(H, 0, 6, H);
  const L = H + 48;
  x.fillStyle = '#f2c56b'; x.font = '28px Georgia, serif'; x.fillText('DELVE RPG', L, 70);
  x.fillStyle = '#efe8da'; x.font = '64px Georgia, serif'; x.fillText(`${C.n}, level ${S.level}`, L, 150);
  x.fillStyle = '#a49f96'; x.font = '22px system-ui, sans-serif';
  const St = S.story || {}; x.fillText(St.final ? 'Freed the Hollow King' : `Story chapter ${St.ch || 0} of 8`, L, 188);
  const stats = [['Deepest depth', S.best || 0], ['Bosses slain', S.bossKills], ['Foes slain', fmt(S.kills)], ['Best rift', (S.rift && S.rift.cleared) || 0], ['Best Pit wave', S.arenaBest || 0], ['Achievements', `${Object.keys(S.ach || {}).length}/${ACH.length}`]];
  stats.forEach(([k, v], i) => {
    const cx = L + (i % 2) * 250, cy = 250 + Math.floor(i / 2) * 92;
    x.fillStyle = '#7d786e'; x.font = '16px system-ui, sans-serif'; x.fillText(k.toUpperCase(), cx, cy);
    x.fillStyle = '#efe8da'; x.font = '600 40px system-ui, sans-serif'; x.fillText(String(v), cx, cy + 44);
  });
  const w = S.equip.weapon; x.font = '20px system-ui, sans-serif'; x.fillStyle = w && w.set ? '#5fd38a' : w ? ['#bdb7a7', '#74c269', '#5c8ff2', '#b56ff2', '#f19a33'][w.rarity] : '#a49f96';
  wrapText(x, w ? `Wielding ${w.name}` : 'Fighting bare-handed', L, 548, W - L - 40, 26);
  x.fillStyle = '#5a564e'; x.font = '15px system-ui, sans-serif'; x.fillText(`${fmtTime(S.time || 0)} played`, L, 596);
  return cv.toDataURL('image/png');
}
function runSummary() {
  return `Delve RPG: ${clsOf().n} level ${S.level}, deepest depth ${S.best || 0}, ${S.bossKills} bosses, ${fmt(S.kills)} foes, best rift ${(S.rift && S.rift.cleared) || 0}, best Pit wave ${S.arenaBest || 0}.${canLink() ? ' Play free: ' + playUrl() : ''}`;
}
function showShare(url, title, note) {
  const el = $('#share');
  el.innerHTML = `<div class="share-in"><header><b>${esc(title)}</b><button class="x" type="button" id="shareX">Close</button></header>
    <img src="${url}" alt="${esc(title)}"><p class="hint">${esc(note || 'If your browser blocks saving, right-click or long-press the image to save it.')}</p>
    <div class="acts"><button class="btn" type="button" id="shareCopy">Copy image</button><button class="btn ghost" type="button" id="shareSave">Save image</button><button class="btn ghost" type="button" id="shareText">Copy summary</button></div></div>`;
  el.hidden = false; el.dataset.url = url;
}
// Saving: inside claude.ai the page asks the viewer through the downloads capability; elsewhere a plain download.
let dlNS = null;
try { if (window.claude && window.claude.use) window.claude.use('downloads').then((n) => { dlNS = n; }, () => {}); } catch (err) { /* not hosted in claude.ai */ }
async function saveImage(url) {
  const blob = await (await fetch(url)).blob(), name = `delve-rpg-${Date.now()}.png`;
  if (dlNS) {
    try { await dlNS.save({ filename: name, data: blob }); toast('Image saved.', 'var(--ok)'); }
    catch (err) { if (err && err.code === 'declined') return; toast('Saving is unavailable here. Right-click or long-press the image instead.', 'var(--muted)', true); }
    return;
  }
  if (window.claude && window.claude.use) { toast('Saving is unavailable here. Right-click or long-press the image instead.', 'var(--muted)', true); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function copyImage(url) {
  try { const b = await (await fetch(url)).blob(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); toast('Image copied.', 'var(--ok)'); }
  catch (err) { toast('Copying images is blocked here. Save it instead.', 'var(--muted)'); }
}
document.addEventListener('click', async (ev) => {
  const id = ev.target && ev.target.id;
  if (id === 'shareX') $('#share').hidden = true;
  else if (id === 'shareCopy') copyImage($('#share').dataset.url);
  else if (id === 'shareSave') saveImage($('#share').dataset.url);
  else if (id === 'shareText') { try { await navigator.clipboard.writeText(runSummary()); toast('Summary copied.', 'var(--ok)'); } catch (err) { toast(runSummary(), 'var(--muted)', true); } }
  else if (id === 'runCard') { const u = await makeRunCard(); showShare(u, 'Run card'); }
});

// ================= seed codes (daily and shared rifts) =================
const MOD_L = { swift: 'S', brutal: 'B', horde: 'H', elite: 'E', glass: 'G', dark: 'L', volatile: 'V', drain: 'D', frenzy: 'F' };
const riftCode = (tier, mods, seed) => `HD-${tier}-${mods.map((m) => MOD_L[m]).join('')}-${(seed >>> 0).toString(36).toUpperCase()}`;
function parseRiftCode(code) {
  const m = String(code || '').trim().toUpperCase().match(/^HD-(\d{1,2})-([SBHEGLVDF]{1,3})-([0-9A-Z]{1,8})$/);
  if (!m) return null;
  const inv = Object.fromEntries(Object.entries(MOD_L).map(([k, v]) => [v, k]));
  const mods = [...new Set(m[2].split('').map((c) => inv[c]))];
  const tier = clamp(+m[1], 1, 30), seed = parseInt(m[3], 36) >>> 0;
  return seed ? { tier, mods, seed, code: riftCode(tier, mods, seed) } : null;
}
// Challenge links: a rift code can travel as a link (?rift=HD-4-SB-1A2B3C). A code is also found inside any pasted text,
// so a whole message or link can go straight into the "Play a code" box.
const findRiftCode = (text) => { const m = String(text || '').toUpperCase().match(/HD-\d{1,2}-[SBHEGLVDF]{1,3}-[0-9A-Z]{1,8}/); return m ? parseRiftCode(m[0]) : null; };
const canLink = () => /^https?:$/.test(location.protocol) && !window.claude;
const playUrl = () => location.origin + location.pathname;
const riftLink = (code) => `${playUrl()}?rift=${code}`;
let pendingRift = null;
try { pendingRift = findRiftCode(new URLSearchParams(location.search).get('rift')); } catch (err) { pendingRift = null; }
function announcePendingRift() {
  if (!pendingRift) return;
  toast(`A friend's rift is waiting: ${pendingRift.code} (tier ${pendingRift.tier}). Walk to the Delve and choose Rift Trials to race it.`, 'var(--brass)', true);
}
function copyChallenge(code, secs) {
  const link = canLink(), say = secs ? `I sealed this Delve RPG rift in ${fmtClock(secs)}. Same floors, same foes. Beat it:` : 'Race me in Delve RPG, same floors, same foes:';
  const t = link ? `${say} ${riftLink(code)}` : code;
  // on a phone the share sheet is the natural way to send a link; everywhere else it goes to the clipboard
  if (link && navigator.share && window.matchMedia('(pointer: coarse)').matches) { navigator.share({ title: 'Delve RPG', text: say, url: riftLink(code) }).catch(() => {}); return; }
  try { navigator.clipboard.writeText(t).then(() => toast(link ? 'Challenge link copied. Send it to a friend.' : 'Code copied: ' + t, 'var(--ok)'), () => toast(t, 'var(--muted)', true)); } catch (err) { toast(t, 'var(--muted)', true); }
}
// the moment a rift is sealed is when a time is worth showing off: offer the link there, and keep it in the Delve for later
function dareToast(code, secs) {
  const box = $('#toasts'), el = document.createElement('div'); el.className = 'toast big dare';
  const s = document.createElement('span'); s.textContent = `Sealed in ${fmtClock(secs)}. Dare a friend to beat it.`;
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.textContent = (pad.on ? padKey(10) + ' · ' : '') + (canLink() ? (navigator.share && window.matchMedia('(pointer: coarse)').matches ? 'Send challenge' : 'Copy challenge link') : 'Copy code');
  b.addEventListener('click', () => { copyChallenge(code, secs); el.remove(); });
  el.append(s, b); box.prepend(el); setTimeout(() => el.remove(), 14000);
}
const dayKey = () => { const d = new Date(); return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`; }; // the UTC day, as the Daily Rift and its board name it
function dailyCode() {
  const key = dayKey();
  let h = 2166136261; for (const c of key + 'daily') h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const seed = h >>> 0;
  return withSeed(seed, () => { const keys = Object.keys(RIFT_MODS), mods = []; while (mods.length < 2) { const q = pick(keys); if (!mods.includes(q)) mods.push(q); } return riftCode(4, mods, seed); });
}
