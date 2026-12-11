// ================= inside your home =================
// "Go inside" at Your Home loads this room: a small level of its own, still counted as being in town (gear changes,
// menus and online play work as they do outside): a bed, a desk and a rug, the fireplace (which opens the Home menu)
// and the door out. It grows with the house. Other players never see
// in, and you do not see them while you are here (online, your scene is 'home:<you>').
const HOME_SIZE = [[9, 7], [11, 8], [12, 9], [14, 10], [16, 11]]; // inner floor, by house level
const HOME_DOOR_OUT = { x: 8.5, z: 12.6 }; // where you stand in the village after coming out
const inHome = () => !!(LV && LV.home);
function genHome() {
  const [iw, ih] = HOME_SIZE[clamp(S.home.house || 0, 0, 4)], W = iw + 2, H = ih + 2;
  const g = new Uint8Array(W * H); // 0 wall, 1 floor
  for (let j = 1; j <= ih; j++) for (let i = 1; i <= iw; i++) g[j * W + i] = 1;
  const door = Math.floor(W / 2);
  return { type: 'town', home: true, depth: 0, w: W, h: H, g, iw, ih, door, start: { x: door + 0.5, z: ih + 0.3 }, explored: new Uint8Array(W * H).fill(1), homeLights: [] };
}
function setHomeLights() {
  scene.background = new THREE.Color(0x0d0b0f); scene.fog = new THREE.Fog(0x0d0b0f, 40, 90);
  if (sky.parent) scene.remove(sky);
  hemi.intensity = 2.4; hemi.color.setHex(0xffe0b8); hemi.groundColor.setHex(0x4a3428);
  sun.intensity = 0; sun.castShadow = false; torch.intensity = 0; torch.castShadow = false;
  for (const l of torchPool) l.intensity = 0;
  setAmbient('crypt');
  Post.grade([0.92, 0.96, 1.08], [1.1, 1.0, 0.86], 1.08, 0.28, 0.9, 1.0);
}
function buildHomeInside() {
  const L = LV, W = worldMats(), grp = new THREE.Group(), iw = L.iw, ih = L.ih, x1 = iw + 1, z1 = ih + 1;
  const solidAt = (x, z, w = 1, d = 1) => { for (let j = Math.floor(z); j < Math.ceil(z + d); j++) for (let i = Math.floor(x); i < Math.ceil(x + w); i++) if (L.g[j * L.w + i] === 1) L.g[j * L.w + i] = 3; };
  // floor boards and a rug
  grp.add(mesh(G.box, W.timber, iw, 0.1, ih, 1 + iw / 2, -0.05, 1 + ih / 2));
  for (let j = 1; j <= ih; j++) grp.add(mesh(G.box, W.beam, iw, 0.012, 0.03, 1 + iw / 2, 0.006, j));
  grp.add(mesh(G.box, mat(0x7a2e2e), Math.min(5, iw - 4), 0.02, Math.min(3.4, ih - 3), 1 + iw / 2, 0.02, 1 + ih / 2 + 0.4));
  grp.add(mesh(G.box, mat(0xc8a050), Math.min(5, iw - 4) - 0.5, 0.025, Math.min(3.4, ih - 3) - 0.5, 1 + iw / 2, 0.022, 1 + ih / 2 + 0.4));
  // walls: tall at the back and sides, low at the front so the camera (to the south, looking down) sees in
  const wallH = 2.6;
  grp.add(mesh(G.box, W.plaster, iw + 2, wallH, 1, 1 + iw / 2, wallH / 2, 0.5)); // back
  grp.add(mesh(G.box, W.plaster, 1, wallH, ih, 0.5, wallH / 2, 1 + ih / 2)); // left
  grp.add(mesh(G.box, W.plaster, 1, wallH, ih, x1 + 0.5, wallH / 2, 1 + ih / 2)); // right
  for (const [x, w] of [[0, L.door], [L.door + 1, L.w - L.door - 1]]) grp.add(mesh(G.box, W.plaster, w, 0.45, 1, x + w / 2, 0.225, z1 + 0.5)); // front, either side of the door
  grp.add(mesh(G.box, W.beam, iw + 2, 0.18, 1.06, 1 + iw / 2, wallH + 0.09, 0.5), mesh(G.box, W.beam, 1.06, 0.18, ih, 0.5, wallH + 0.09, 1 + ih / 2), mesh(G.box, W.beam, 1.06, 0.18, ih, x1 + 0.5, wallH + 0.09, 1 + ih / 2));
  for (let x = 3; x < iw; x += 4) grp.add(mesh(G.box, W.beam, 0.2, wallH, 0.12, x, wallH / 2, 1.02)); // timber posts on the back wall
  grp.add(mesh(G.box, W.door, 1, 0.06, 1, L.door + 0.5, 0.03, z1 + 0.5), mesh(G.box, mat(0x3a2a1a), 1.1, 0.12, 0.12, L.door + 0.5, 0.06, z1 + 0.05)); // threshold
  // windows glowing on the back wall
  for (const wx of [2.2, iw - 0.2]) grp.add(mesh(G.box, W.window, 1.0, 0.8, 0.05, wx, 1.6, 1.03), mesh(G.box, W.beam, 1.15, 0.08, 0.1, wx, 1.6, 1.05), mesh(G.box, W.beam, 0.08, 0.95, 0.1, wx, 1.6, 1.05));
  const cx = 1 + iw / 2;
  // fireplace, back wall centre
  grp.add(mesh(G.box, W.stone, 2.2, 2.0, 0.8, cx, 1.0, 1.4), mesh(G.box, mat(0x120c0a), 1.2, 0.8, 0.3, cx, 0.45, 1.68), mesh(G.box, W.stone, 2.5, 0.16, 0.95, cx, 2.05, 1.45));
  grp.add(mesh(G.oct, mat(0xff8a2a, 3.2), 0.5, 0.5, 0.3, cx, 0.35, 1.7), mesh(G.oct, mat(0xffd06a, 3.5), 0.3, 0.4, 0.2, cx, 0.45, 1.75));
  solidAt(cx - 1.1, 1, 2.2, 1); L.homeLights.push({ x: cx, y: 1.0, z: 2.2, col: 0xff9a4a, k: 1.4 });
  const station = (x, z, label, verb, act, ly = 2.2) => addInteract({ x, z, r: 1.35, label, ly, cls: 'npc', verb, act });
  // the fire is the heart of the house: it opens the Home menu (every tab), as the front door did before
  station(cx, 2.9, 'Home', 'Open your home', () => openPanel('home'), 2.6);
  // bed, back left
  grp.add(mesh(G.box, W.timber, 1.5, 0.45, 2.3, 2.0, 0.22, 2.3), mesh(G.box, mat(0xe8e0d0), 1.36, 0.14, 2.1, 2.0, 0.52, 2.35), mesh(G.box, mat(0x3a5a8a), 1.4, 0.16, 1.4, 2.0, 0.6, 2.75), mesh(G.box, mat(0xf4efe4), 1.0, 0.18, 0.45, 2.0, 0.66, 1.5), mesh(G.box, W.timber, 1.6, 0.9, 0.12, 2.0, 0.45, 1.1));
  solidAt(1.25, 1.15, 1.5, 2.3);
  // a writing desk with a candle, left wall nearer the front
  const dx0 = 1.6, dz0 = 1 + ih * 0.78;
  grp.add(mesh(G.box, W.timber, 1.0, 0.1, 1.4, dx0, 0.78, dz0), mesh(G.box, W.beam, 0.9, 0.75, 0.1, dx0, 0.38, dz0 - 0.6), mesh(G.box, W.beam, 0.9, 0.75, 0.1, dx0, 0.38, dz0 + 0.6), mesh(G.box, mat(0xe8dcb8), 0.7, 0.02, 0.9, dx0, 0.84, dz0), mesh(G.cyl, mat(0xffd27a, 3), 0.08, 0.16, 0.08, dx0 - 0.3, 0.92, dz0 - 0.5));
  solidAt(dx0 - 0.5, dz0 - 0.7, 1, 1.4); L.homeLights.push({ x: dx0 + 0.6, y: 1.4, z: dz0, col: 0xffc878, k: 0.55 });
  // the door out
  station(L.door + 0.5, z1 - 0.35, 'Door', 'Go outside', () => leaveHome(), 1.4);
  world.add(grp);
}
function updHome() { // the fire and candles flicker
  if (!inHome()) return;
  torchPool.forEach((l, i) => {
    const s = i < Q.pool && LV.homeLights[i]; if (!s) { l.intensity = 0; return; }
    l.position.set(s.x, s.y, s.z); l.color.setHex(s.col); l.distance = 12;
    l.intensity = 9 * s.k * (0.86 + 0.08 * Math.sin(elapsed * 11 + i * 1.7) + 0.06 * Math.sin(elapsed * 23 + i));
  });
}
function enterHome() {
  if (!LV || LV.type !== 'town' || RUN || inHome()) return;
  closePanel();
  clearWorld(); spinners = [];
  LV = genHome(); bossRef = null; $('#bossBar').hidden = true;
  setHomeLights(); buildHomeInside();
  P.x = LV.start.x; P.z = LV.start.z; P.face = Math.PI; P.kx = P.kz = 0; P.lx = P.x; P.lz = P.z;
  ST = calcStats();
  placePlayerMesh(); snapCamera(); releaseLock();
  P.u.uRim.value.setRGB(0.08, 0.05, 0.03);
  spawnPet();
  sfx('door');
  partyPresence(true);
  warmLevel();
}
function leaveHome() {
  if (!inHome()) return;
  closePanel();
  const hp = P.hp; loadTown(); P.hp = Math.min(hp, ST.maxHp) || ST.maxHp;
  P.x = HOME_DOOR_OUT.x; P.z = HOME_DOOR_OUT.z; P.face = 0; P.lx = P.x; P.lz = P.z;
  placePlayerMesh(); snapCamera();
  sfx('door');
  partyPresence(true);
}
