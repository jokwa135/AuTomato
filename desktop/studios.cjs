const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_STUDIOS = [
  { id: 'higgsfield', name: 'Higgsfield', url: 'https://higgsfield.ai/', partition: 'persist:higgsfield', shareable: true, icon: 'higgsfield.ico', enabled: true },
  { id: 'flow', name: 'Flow', url: 'https://flow.google.com/', partition: 'persist:flow', shareable: true, icon: 'flow.png', enabled: true },
  { id: 'symphony', name: 'Symphony', url: 'https://ads.tiktok.com/creative/creativestudio/home/en', partition: 'persist:symphony', shareable: true, icon: 'symphony.svg', enabled: true },
  { id: 'tiktok', name: 'TikTok Studio', url: 'https://www.tiktok.com/tiktokstudio/upload', partition: 'persist:tiktok', shareable: false, icon: 'tiktok-studio.png', enabled: true },
  { id: 'capcut', name: 'CapCut Web', url: 'https://www.capcut.com/my-edit', partition: 'persist:capcut', shareable: true, icon: 'capcut.ico', enabled: true },
  { id: 'clipscript', name: 'ClipScript', url: 'https://clipscript.jsxcreatives.com/', partition: 'persist:clipscript', shareable: true, icon: 'clipscript.png', enabled: true },
  { id: 'shop', name: 'TikTok Shop', url: 'https://www.tiktok.com/shop', partition: 'persist:shop', shareable: true, icon: 'tiktok-shop.png', enabled: true },
  { id: 'shopee', name: 'Shopee', url: 'https://affiliate.shopee.ph/offer/product_offer', partition: 'persist:shopee', shareable: true, icon: 'shopee.png', enabled: true }
];

const LEGACY_BUILTIN_ICONS = {
  symphony: { from: 'symphony.ico', to: 'symphony.svg' },
  tiktok: { from: 'tiktok.ico', to: 'tiktok-studio.png' },
  shop: { from: 'tiktok.ico', to: 'tiktok-shop.png' }
};

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function sanitizeStudio(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('Studio entry must be an object');
  const id = String(raw.id || fallback.id || '').trim().toLowerCase();
  if (!ID_RE.test(id) || id === 'test') throw new Error(`Invalid studio id "${id}" (use lowercase letters, digits, - or _)`);
  const name = String(raw.name || fallback.name || id).trim().slice(0, 48);
  if (!name) throw new Error('Studio name is required');
  const urlStr = String(raw.url || fallback.url || '').trim();
  let parsed;
  try { parsed = new URL(urlStr); } catch { throw new Error(`Invalid studio URL for ${id}`); }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error(`Studio URL for ${id} must use http or https without credentials`);
  }
  const partition = typeof raw.partition === 'string' && raw.partition.startsWith('persist:')
    ? raw.partition
    : (fallback.partition || `persist:${id}`);
  const shareable = typeof raw.shareable === 'boolean' ? raw.shareable : (fallback.shareable !== undefined ? fallback.shareable : true);
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : (fallback.enabled !== undefined ? fallback.enabled : true);
  const icon = typeof raw.icon === 'string' && raw.icon.trim() && !/[\\/:*?"<>|]/.test(raw.icon) ? raw.icon.trim() : (fallback.icon || null);
  const idleRaw = raw.idleMinutes != null ? Number(raw.idleMinutes) : fallback.idleMinutes;
  const idleMinutes = Number.isFinite(idleRaw) && idleRaw >= 1 && idleRaw <= 720 ? Math.round(idleRaw) : null;
  const builtin = Boolean(fallback.builtin ?? DEFAULT_STUDIOS.some(d => d.id === id));
  return { id, name, url: parsed.href, partition, shareable, enabled, icon, idleMinutes, builtin };
}

function defaultStudioMap() {
  const map = {};
  for (const item of DEFAULT_STUDIOS) map[item.id] = sanitizeStudio(item, { builtin: true });
  return map;
}

function loadStudios(dataDir) {
  const file = path.join(dataDir, 'studios.json');
  const defaults = defaultStudioMap();
  if (!fs.existsSync(file)) return { file, studios: defaults };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.studios) ? raw.studios : []);
    if (!list.length) return { file, studios: defaults };
    const merged = {};
    for (const entry of list) {
      try {
        const base = defaults[String(entry?.id || '').toLowerCase()] || {};
        const clean = sanitizeStudio(entry, base);
        const upgrade = LEGACY_BUILTIN_ICONS[clean.id];
        if (upgrade && clean.icon === upgrade.from) clean.icon = upgrade.to;
        merged[clean.id] = clean;
      } catch {}
    }
    // Ensure any newly introduced built-in studio is still available unless explicitly present.
    for (const [id, def] of Object.entries(defaults)) {
      if (!merged[id]) merged[id] = def;
    }
    return { file, studios: merged };
  } catch {
    return { file, studios: defaults };
  }
}

function saveStudios(file, studiosMap) {
  const list = Object.values(studiosMap);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, studios: list }, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return list;
}

module.exports = { DEFAULT_STUDIOS, sanitizeStudio, defaultStudioMap, loadStudios, saveStudios };
