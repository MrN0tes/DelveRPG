// ================= rift codes (a server rift travels to the other players as one) =================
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
