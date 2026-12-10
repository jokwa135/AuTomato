const { app, BrowserWindow, WebContentsView, Menu, Tray, Notification, protocol, net, ipcMain, dialog, session, shell, nativeImage, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createBridge, safeUrl, validateUrl } = require('./bridge.cjs');
const { PageAutomation } = require('./automation.cjs');
const { DEFAULT_LAYOUT, DEFAULT_APPEARANCE, normalizeLayout, normalizeAppearance, themeTokens } = require('./preferences.cjs');
const storageTools = require('./storage.cjs');
const studioTools = require('./studios.cjs');

// Register secure custom protocol for serving local asset/download thumbnails to the React shell.
protocol.registerSchemesAsPrivileged([
  { scheme: 'automato-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

const ROOT = path.resolve(__dirname, '..');
const PKG_VERSION = require('../package.json').version;
const CORE_VERSION = '2.0.0';
const storage = storageTools.prepareStorage();
const DATA = storage.dataDir;
const hadWorkspace = ['profile', 'assets', 'layout.json'].some(name => fs.existsSync(path.join(DATA, name)));
for (const name of ['', 'profile', 'cache', 'temp', 'assets', 'downloads', 'previews']) fs.mkdirSync(path.join(DATA, name), { recursive: true });
process.env.TEMP = process.env.TMP = path.join(DATA, 'temp');
if (process.platform !== 'win32') process.env.TMPDIR = path.join(DATA, 'temp') + path.sep;

app.setName('AuTomato');
if (process.platform === 'win32') app.setAppUserModelId('com.automatobot.desktop');
app.setPath('userData', path.join(DATA, 'profile'));
app.setPath('sessionData', path.join(DATA, 'profile'));
app.setPath('temp', path.join(DATA, 'temp'));
app.setPath('logs', path.join(DATA, 'logs'));
app.commandLine.appendSwitch('disk-cache-dir', path.join(DATA, 'cache'));
// Keep studios rendering while the window is covered or minimized, so agents can work without it on screen.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const loadedStudios = studioTools.loadStudios(DATA);
const studiosFile = loadedStudios.file;
let STUDIOS = loadedStudios.studios;

const fixtureMode = process.env.AUTOMATO_TEST_MODE === '1';
const settingsFile = path.join(DATA, 'layout.json');
let layout = { ...DEFAULT_LAYOUT }, appearance = { ...DEFAULT_APPEARANCE };
try { layout = normalizeLayout(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch {}
const appearanceFile = path.join(DATA, 'appearance.json');
try { appearance = normalizeAppearance(JSON.parse(fs.readFileSync(appearanceFile, 'utf8'))); } catch {}

const notifFile = path.join(DATA, 'notifications.json');
let notifSettings = { enabled: true, authAlerts: true, crashes: true, downloads: false, agentAlerts: true, updates: true };
try { notifSettings = { ...notifSettings, ...JSON.parse(fs.readFileSync(notifFile, 'utf8')) }; } catch {}

const trayFile = path.join(DATA, 'tray.json');
let traySettings = { enabled: !fixtureMode, closeToTray: false };
try { traySettings = { ...traySettings, ...JSON.parse(fs.readFileSync(trayFile, 'utf8')) }; } catch {}
if (fixtureMode) traySettings = { enabled: false, closeToTray: false };

const firstEnabledStudio = () => Object.values(STUDIOS).find(s => s.enabled !== false)?.id || 'higgsfield';

let window, bgWindow = null, appearanceWindow, setupWindow, tray = null, bridge;
let restartPending = false, activeStudio = fixtureMode ? 'test' : firstEnabledStudio(), nextId = 1;
const BG_BOUNDS = { x: 0, y: 0, width: 1440, height: 900 };
let surface = { x: 280, y: 152, width: 900, height: 580 };
let quitting = false;
let assetsRevision = 0, resizing = false, resizeToken = 0, modalOverlay = false, frontTab = null;
let agentsPaused = false;
let latestUpdateInfo = null;

const tabs = new Map();
const tabsByWcId = new Map();
const selected = new Map();
const sessions = new Set();
const automation = new PageAutomation();

// ---- Multi-agent studios, suspension, network & activity ----
const LEASE_MS = 10 * 60 * 1000;
const CAPTURE_IDLE_MS = 60 * 1000;
const MAX_SHARED_TABS = 4;
const MAX_NET = 150;
const MAX_NET_BODIES = 40;
const MAX_ACTIVITY = 120;
const leases = new Map();          // studio -> { owner, expires, pid }
const tabLeases = new Map();       // tabId -> { owner, expires, pid }
const suspended = new Map();       // studio -> { url, title, at, reason }
const activeDownloads = new Map(); // studio -> count
const downloadWaiters = [];
const netWaiters = [];
const activityLog = [];
let nextActivityId = 1;

const downloadIndexFile = path.join(DATA, 'downloads-index.json');
let downloadLog = [];
try { downloadLog = JSON.parse(fs.readFileSync(downloadIndexFile, 'utf8')); if (!Array.isArray(downloadLog)) downloadLog = []; } catch {}
const suspendFile = path.join(DATA, 'suspend.json');
let suspendSettings = { enabled: true, idleMinutes: 15 };
try { suspendSettings = normalizeSuspend(JSON.parse(fs.readFileSync(suspendFile, 'utf8'))); } catch {}

const READ_ONLY_COMMANDS = new Set([
  'status', 'studios', 'tabs', 'inspect', 'dom', 'net', 'images', 'screenshot',
  'assets', 'storage', 'activity', 'studios-config', 'notifications-settings',
  'tray-settings', 'suspend-settings', 'check-updates', 'test-state'
]);

const MUTATING_BRIDGE_GUARD = new Set([
  'switch', 'select-tab', 'close-tab', 'new-tab', 'ensure', 'navigate', 'reload',
  'back', 'type', 'click', 'hover', 'fill', 'press', 'scroll', 'upload', 'upload-picker',
  'viewport', 'suspend', 'wake', 'import', 'batch'
]);

function normalizeSuspend(value = {}, base = { enabled: true, idleMinutes: 15 }) {
  const enabled = typeof value.enabled === 'boolean' ? value.enabled : base.enabled;
  const minutes = Number(value.idleMinutes);
  return { enabled, idleMinutes: Number.isFinite(minutes) && minutes >= 1 && minutes <= 720 ? Math.round(minutes) : base.idleMinutes };
}

function codedError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; }
}

function detectAuthState(url = '') {
  if (!url || url.startsWith('file:') || url === 'about:blank') return 'unknown';
  if (/accounts\.google\.com|\/login\b|\/signin\b|\/sign-in\b|\/passport\b|\/oauth\/authorize/i.test(url)) return 'signed_out';
  return 'signed_in';
}

function studioName(id) { return STUDIOS[id]?.name || id; }
function knownStudio(id) {
  if ((!STUDIOS[id] || STUDIOS[id].enabled === false) && !(fixtureMode && id === 'test')) {
    throw codedError('BAD_ARGS', 'Unknown studio');
  }
  return id;
}
function partitionStudio(partition) { return Object.keys(STUDIOS).find(id => STUDIOS[id].partition === partition) || 'test'; }

function lease(studio) {
  const held = leases.get(studio);
  if (held && (held.expires <= Date.now() || !isPidAlive(held.pid))) {
    leases.delete(studio);
    return null;
  }
  return held || null;
}

function tabLease(tabId) {
  const held = tabLeases.get(tabId);
  if (held && (held.expires <= Date.now() || !isPidAlive(held.pid))) {
    tabLeases.delete(tabId);
    return null;
  }
  return held || null;
}

function activeTabLeases(studio) {
  const out = [];
  for (const tab of studioTabs(studio)) {
    const held = tabLease(tab.id);
    if (held) out.push({ tab, ...held });
  }
  return out;
}

function checkExclusive(studio, owner) {
  const held = lease(studio);
  if (held && held.owner !== owner) {
    const seconds = Math.ceil((held.expires - Date.now()) / 1000);
    throw codedError('STUDIO_LEASED', `${studioName(studio)} is in use by agent ${held.owner} (frees in ${seconds}s)`, { retryAfter: seconds, leasedBy: held.owner });
  }
}

function checkLease(studio, owner, ownerPid = null) {
  checkExclusive(studio, owner);
  const held = lease(studio);
  const otherTabs = activeTabLeases(studio).filter(x => x.owner !== owner);
  if (otherTabs.length) {
    const first = otherTabs[0];
    const seconds = Math.ceil((first.expires - Date.now()) / 1000);
    throw codedError('STUDIO_LEASED', `${studioName(studio)} is in use by agent ${first.owner} (frees in ${seconds}s)`, { retryAfter: seconds, leasedBy: first.owner });
  }
  if (owner) {
    const fresh = !held;
    const pid = Number.isInteger(Number(ownerPid)) && Number(ownerPid) > 0 ? Number(ownerPid) : (held?.pid || null);
    leases.set(studio, { owner: String(owner), expires: Date.now() + LEASE_MS, pid });
    if (fresh) { publish(); updateTrayMenu(); }
  }
}

function checkTabLease(tab, owner, ownerPid = null) {
  checkExclusive(tab.studio, owner);
  if (!STUDIOS[tab.studio]?.shareable) {
    return checkLease(tab.studio, owner, ownerPid);
  }
  const held = tabLease(tab.id);
  if (held && held.owner !== owner) {
    const seconds = Math.ceil((held.expires - Date.now()) / 1000);
    throw codedError('STUDIO_LEASED', `Tab ${tab.id} in ${studioName(tab.studio)} is in use by agent ${held.owner} (frees in ${seconds}s)`, { retryAfter: seconds, leasedBy: held.owner });
  }
  if (owner) {
    const fresh = !held;
    const pid = Number.isInteger(Number(ownerPid)) && Number(ownerPid) > 0 ? Number(ownerPid) : (held?.pid || null);
    tabLeases.set(tab.id, { owner: String(owner), expires: Date.now() + LEASE_MS, pid });
    tab.lastOwner = String(owner);
    if (fresh) { publish(); updateTrayMenu(); }
  }
}

function touch(tab) {
  if (!tab) return;
  tab.lastUsed = Date.now();
  setTabCapture(tab, true);
}

function setTabCapture(tab, want) {
  if (!tab || tab.view.webContents.isDestroyed()) return;
  if (want && !tab.capturing) {
    try { tab.view.webContents.incrementCapturerCount(undefined, false, true); tab.capturing = true; } catch {}
  } else if (!want && tab.capturing) {
    try { tab.view.webContents.decrementCapturerCount(false, true); tab.capturing = false; } catch {}
  }
}

function tabNeedsActiveCapture(tab, now = Date.now()) {
  if (!tab || tab.view.webContents.isDestroyed()) return false;
  if (tab.id === selected.get(activeStudio) && window && !window.isDestroyed() && !window.isMinimized() && window.isVisible()) return true;
  if (lease(tab.studio) || tabLease(tab.id)) return true;
  if ((activeDownloads.get(tab.studio) || 0) > 0) return true;
  if (now - (tab.lastUsed || 0) < CAPTURE_IDLE_MS) return true;
  return false;
}

function syncCaptureStates() {
  const now = Date.now();
  let changed = false;
  for (const tab of tabs.values()) {
    if (tab.view.webContents.isDestroyed()) continue;
    const want = tabNeedsActiveCapture(tab, now);
    if (want !== Boolean(tab.capturing)) {
      setTabCapture(tab, want);
      changed = true;
    }
    if (tab.host === 'bg') {
      const shouldBeVisible = want;
      if (tab.visible !== shouldBeVisible) {
        try { tab.view.setVisible(shouldBeVisible); tab.visible = shouldBeVisible; } catch {}
      }
    }
  }
  if (changed) publish();
}

function studioTabs(studio) { return [...tabs.values()].filter(tab => tab.studio === studio && !tab.view.webContents.isDestroyed()); }

let downloadSaveQueued = false;
function saveDownloadIndex() {
  if (downloadLog.length > 2000) downloadLog = downloadLog.slice(-2000);
  if (downloadSaveQueued) return;
  downloadSaveQueued = true;
  setImmediate(() => {
    downloadSaveQueued = false;
    const payload = JSON.stringify(downloadLog);
    fs.promises.writeFile(downloadIndexFile, payload).catch(() => {});
  });
}

function sendNotification({ title, body, studio = null, category = 'agentAlerts', silent = false }) {
  if (fixtureMode || !notifSettings.enabled) return { sent: false, reason: 'disabled' };
  if (category && notifSettings[category] === false) return { sent: false, reason: 'category_muted' };
  if (!Notification.isSupported()) return { sent: false, reason: 'unsupported' };
  try {
    const iconPath = path.join(__dirname, 'assets', 'automato.png');
    const n = new Notification({
      title: String(title || 'AuTomato').slice(0, 120),
      body: String(body || '').slice(0, 300),
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      silent: Boolean(silent)
    });
    n.on('click', () => {
      if (window && !window.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      }
      if (studio && STUDIOS[studio]) {
        try { switchStudio(studio); } catch {}
      }
    });
    n.show();
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

let activityTimer = null;
function pushActivity(entry) {
  activityLog.push(entry);
  if (activityLog.length > MAX_ACTIVITY) activityLog.splice(0, activityLog.length - MAX_ACTIVITY);
  if (activityTimer) return;
  activityTimer = setTimeout(() => {
    activityTimer = null;
    if (window && !window.isDestroyed()) {
      window.webContents.send('automato:activity', activityLog.slice(-60));
    }
  }, 80);
}

function waitLoaded(tab, ms) {
  const wc = tab.view.webContents;
  if (!wc.isLoading() && wc.getURL()) return Promise.resolve(true);
  return new Promise(resolve => {
    const done = value => { clearTimeout(timer); wc.removeListener('did-stop-loading', stop); resolve(value); };
    const stop = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    wc.on('did-stop-loading', stop);
  });
}

async function recoverIfCrashed(tab) {
  if (!tab || !tab.crashed || tab.view.webContents.isDestroyed()) return tab;
  tab.crashed = false;
  tab.error = null;
  try {
    tab.view.webContents.reload();
    await waitLoaded(tab, 15000);
  } catch {}
  publish(true);
  return tab;
}

async function ensureTab(studio, owner = null, peek = false) {
  knownStudio(studio);
  if (STUDIOS[studio]?.shareable && owner && !peek) {
    const own = studioTabs(studio);
    const owned = own.find(t => tabLease(t.id)?.owner === owner);
    if (owned) return recoverIfCrashed(owned);
    const free = own.filter(t => !tabLease(t.id));
    if (free.length) {
      const sel = tabs.get(selected.get(studio));
      return recoverIfCrashed(free.find(t => t.lastOwner === owner) || (sel && free.includes(sel) ? sel : free[0]));
    }
    if (own.length >= MAX_SHARED_TABS) {
      const first = activeTabLeases(studio).sort((a, b) => a.expires - b.expires)[0];
      const seconds = first ? Math.ceil((first.expires - Date.now()) / 1000) : 60;
      throw codedError('STUDIO_LEASED', `${studioName(studio)} has ${own.length} active tabs in use (next frees in ${seconds}s)`, { retryAfter: seconds, leasedBy: first?.owner || null });
    }
    const saved = own.length ? null : suspended.get(studio);
    suspended.delete(studio);
    const url = saved?.url || STUDIOS[studio].url;
    const tab = createTab(studio, url, null, {}, { select: false, owner });
    await waitLoaded(tab, 20000);
    return tab;
  }
  const existing = tabs.get(selected.get(studio));
  if (existing && !existing.view.webContents.isDestroyed()) return recoverIfCrashed(existing);
  if (peek) throw codedError('NO_TAB', `${studioName(studio)} has no open tab to peek`);
  const saved = suspended.get(studio);
  suspended.delete(studio);
  const url = saved?.url || (studio === 'test' ? pathToFileURL(path.join(__dirname, 'fixture.html')).href : STUDIOS[studio].url);
  const tab = createTab(studio, url);
  await waitLoaded(tab, 20000);
  return tab;
}

async function targetTab(args = {}, { allowPeek = false } = {}) {
  const peek = Boolean(allowPeek && args.peek);
  let tab;
  if (args.tab != null) {
    tab = tabs.get(Number(args.tab));
    if (!tab || tab.view.webContents.isDestroyed()) throw codedError('NO_TAB', 'Tab not found');
    if (!peek) checkTabLease(tab, args.owner, args.ownerPid);
  } else if (args.studio) {
    knownStudio(args.studio);
    if (!peek) checkExclusive(args.studio, args.owner);
    tab = await ensureTab(args.studio, args.owner, peek);
    if (!peek) checkTabLease(tab, args.owner, args.ownerPid);
  } else {
    tab = assertTab();
    if (!peek) checkTabLease(tab, args.owner, args.ownerPid);
  }
  await recoverIfCrashed(tab);
  if (!peek) {
    touch(tab);
    updateBounds();
  }
  return tab;
}

function refTab(args = {}) {
  const value = automation.references.get(args.ref);
  if (!value || value.tab.view.webContents.isDestroyed()) throw codedError('STALE_REF', 'Stale element reference. Inspect the current tab again.');
  const tab = value.tab;
  if (args.studio && tab.studio !== args.studio) throw codedError('BAD_ARGS', `That reference belongs to ${studioName(tab.studio)}, not ${studioName(args.studio)}`);
  checkTabLease(tab, args.owner, args.ownerPid);
  touch(tab);
  return tab;
}

async function actionTab(args = {}) {
  if (args.ref) return refTab(args);
  return targetTab(args);
}

function suspendStudio(id, reason = 'manual') {
  if (!STUDIOS[id]) throw codedError('BAD_ARGS', 'Unknown studio');
  const held = lease(id);
  if (held) throw codedError('STUDIO_LEASED', `${studioName(id)} is in use by agent ${held.owner}; it cannot be suspended until released`, { retryAfter: Math.ceil((held.expires - Date.now()) / 1000), leasedBy: held.owner });
  const tabHeld = activeTabLeases(id)[0];
  if (tabHeld) throw codedError('STUDIO_LEASED', `${studioName(id)} is in use by agent ${tabHeld.owner}; it cannot be suspended until released`, { retryAfter: Math.ceil((tabHeld.expires - Date.now()) / 1000), leasedBy: tabHeld.owner });
  if ((activeDownloads.get(id) || 0) > 0) throw codedError('BUSY', `${studioName(id)} is still downloading a file`);
  const own = studioTabs(id);
  if (!own.length) return { suspended: id, already: suspended.has(id) };
  if (reason === 'idle' && own.some(tab => tab.view.webContents.isCurrentlyAudible())) throw codedError('BUSY', `${studioName(id)} is playing audio`);
  const chosen = tabs.get(selected.get(id)) || own.at(-1);
  suspended.set(id, { url: chosen.view.webContents.getURL() || STUDIOS[id].url, title: chosen.view.webContents.getTitle(), at: Date.now(), reason });
  for (const tab of own) {
    setTabCapture(tab, false);
    try { (tab.host === 'bg' ? bgWindow : window)?.contentView.removeChildView(tab.view); } catch {}
    tab.host = null;
    tabLeases.delete(tab.id);
    tab.view.webContents.close();
  }
  publish(true);
  updateTrayMenu();
  return { suspended: id, reason };
}

function autoSuspend() {
  if (!suspendSettings.enabled || !window || window.isDestroyed()) return;
  const now = Date.now();
  for (const [id, studio] of Object.entries(STUDIOS)) {
    const idleMs = (studio.idleMinutes || suspendSettings.idleMinutes) * 60000;
    const own = studioTabs(id);
    if (own.length > 1 && (activeDownloads.get(id) || 0) === 0) {
      for (const tab of own) {
        if (tab.id === selected.get(id) || tabLease(tab.id)) continue;
        if (now - (tab.lastUsed || 0) >= idleMs && studioTabs(id).length > 1) {
          try { tab.view.webContents.close(); } catch {}
        }
      }
    }
    if (id === activeStudio) continue;
    const rem = studioTabs(id);
    if (!rem.length) continue;
    const last = Math.max(...rem.map(tab => tab.lastUsed || 0));
    if (now - last < idleMs) continue;
    try { suspendStudio(id, 'idle'); } catch {}
  }
}

function studioInfo(id) {
  const studio = STUDIOS[id] || { id, name: studioName(id), url: '', icon: null, enabled: true, builtin: false, shareable: false, idleMinutes: null };
  const held = lease(id), tabHeld = activeTabLeases(id), own = studioTabs(id), now = Date.now();
  const last = own.length ? Math.max(...own.map(tab => tab.lastUsed || 0)) : 0;
  const owners = [...new Set([held?.owner, ...tabHeld.map(x => x.owner)].filter(Boolean))];
  const maxExp = Math.max(held?.expires || 0, ...tabHeld.map(x => x.expires));
  const primary = tabs.get(selected.get(id)) || own[0];
  const authState = primary ? detectAuthState(primary.view.webContents.getURL()) : 'unknown';
  return {
    id,
    name: studio.name,
    url: studio.url,
    icon: studio.icon || null,
    enabled: studio.enabled !== false,
    builtin: Boolean(studio.builtin),
    idleMinutes: studio.idleMinutes || null,
    loaded: own.length > 0,
    suspended: suspended.has(id),
    crashed: own.some(t => t.crashed),
    capturing: own.some(t => t.capturing),
    authState,
    shareable: Boolean(studio.shareable),
    tabCount: own.length,
    leasedBy: owners[0] || null,
    leasedByAll: owners,
    leaseSeconds: owners.length ? Math.ceil((maxExp - now) / 1000) : 0,
    idleSeconds: own.length ? Math.round((now - last) / 1000) : null
  };
}

function currentTab() { return tabs.get(selected.get(activeStudio)); }
function assertTab() {
  const tab = currentTab();
  if (!tab || tab.view.webContents.isDestroyed()) {
    throw codedError('NO_TAB', suspended.has(activeStudio) ? `${studioName(activeStudio)} is suspended; switch to it or target it with studio to wake it` : 'No active website tab');
  }
  return tab;
}

function uniquePath(folder, name) {
  const parsed = path.parse(path.basename(name)); let target = path.join(folder, parsed.base); let i = 1;
  while (fs.existsSync(target)) target = path.join(folder, `${parsed.name}-${i++}${parsed.ext}`);
  return target;
}

function ensureBgWindow() {
  if (bgWindow && !bgWindow.isDestroyed()) return bgWindow;
  bgWindow = new BrowserWindow({
    width: BG_BOUNDS.width, height: BG_BOUNDS.height, x: 0, y: 0,
    show: false, frame: false, transparent: false,
    skipTaskbar: true, focusable: false, resizable: false,
    movable: false, minimizable: false, maximizable: false,
    closable: false, hasShadow: false, alwaysOnTop: false,
    backgroundColor: '#ffffff', title: 'AuTomato-Host',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  bgWindow.setIgnoreMouseEvents(true);
  bgWindow.setSkipTaskbar(true);
  bgWindow.setOpacity(0);
  bgWindow.showInactive();
  return bgWindow;
}

function attachToHost(tab, wantHost) {
  if (tab.host === wantHost) return;
  const oldWin = tab.host === 'bg' ? bgWindow : (tab.host === 'main' ? window : null);
  const newWin = wantHost === 'bg' ? ensureBgWindow() : window;
  if (oldWin && !oldWin.isDestroyed()) {
    try { oldWin.contentView.removeChildView(tab.view); } catch {}
  }
  if (newWin && !newWin.isDestroyed()) {
    try { newWin.contentView.addChildView(tab.view); tab.host = wantHost; } catch {}
  }
}

function state() {
  const tab = currentTab();
  return {
    name: 'AuTomato',
    version: PKG_VERSION,
    coreVersion: CORE_VERSION,
    patchVersion: 'v2.0',
    local: true,
    active: activeStudio,
    agentsPaused,
    minimized: Boolean(window && !window.isDestroyed() && window.isMinimized()),
    bgHost: Boolean(bgWindow && !bgWindow.isDestroyed()),
    update: latestUpdateInfo,
    studios: Object.keys(STUDIOS).filter(id => STUDIOS[id].enabled !== false).map(studioInfo),
    allStudios: Object.keys(STUDIOS).map(studioInfo),
    tabs: [...tabs.values()].map(t => ({
      id: t.id,
      studio: t.studio,
      active: t.id === selected.get(t.studio),
      owner: tabLease(t.id)?.owner || null,
      title: t.view.webContents.getTitle(),
      url: safeUrl(t.view.webContents.getURL()),
      fullUrl: t.view.webContents.getURL(),
      loading: t.view.webContents.isLoading(),
      canGoBack: t.view.webContents.navigationHistory?.canGoBack?.() || false,
      canGoForward: t.view.webContents.navigationHistory?.canGoForward?.() || false,
      crashed: Boolean(t.crashed),
      authState: detectAuthState(t.view.webContents.getURL()),
      error: t.error || null
    })),
    suspendSettings,
    notifSettings,
    traySettings,
    layout,
    appearance,
    assetsRevision,
    bounds: tab?.view.getBounds(),
    dataDir: DATA,
    assetsDir: path.join(DATA, 'assets'),
    downloadDir: path.join(DATA, 'downloads')
  };
}

let publishTimer = null;
function sendStateNow() {
  publishTimer = null;
  const snapshot = state();
  for (const target of [window, appearanceWindow]) {
    if (target && !target.isDestroyed()) target.webContents.send('automato:state', snapshot);
  }
}

function publish(immediate = false) {
  if (immediate || fixtureMode) {
    if (publishTimer) { clearTimeout(publishTimer); publishTimer = null; }
    sendStateNow();
    return;
  }
  if (publishTimer) return;
  publishTimer = setTimeout(sendStateNow, 40);
}

function sameBounds(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

function updateBounds() {
  if (!window || window.isDestroyed()) return;
  const current = currentTab();
  const windowLive = !window.isMinimized() && window.isVisible();
  const mainUsable = !resizing && !modalOverlay && windowLive && !!current && !current.view.webContents.isDestroyed();
  // During a brief drawer/drag resize while the window is still visible, keep the active tab attached to `main`
  // and just hide it (`setVisible(false)`) instead of reparenting across BrowserWindows (avoids ~100ms GPU hitch).
  const keepCurrentOnMainHidden = resizing && !modalOverlay && windowLive && !!current && !current.view.webContents.isDestroyed();
  let bounds = null;
  if (mainUsable) {
    const size = window.getContentBounds();
    const x = Math.max(0, Math.round(surface.x)), y = Math.max(0, Math.round(surface.y));
    const w = Math.max(300, Math.round(surface.width || 900));
    const h = Math.max(200, Math.round(surface.height || 580));
    bounds = { x, y, width: Math.max(300, Math.min(w, Math.max(1, size.width - x))), height: Math.max(200, Math.min(h, Math.max(1, size.height - y))) };
  }
  const now = Date.now();
  for (const tab of tabs.values()) {
    if (tab.view.webContents.isDestroyed()) continue;
    const needsCapture = tabNeedsActiveCapture(tab, now);
    setTabCapture(tab, needsCapture);
    if (mainUsable && tab.id === current.id) {
      attachToHost(tab, 'main');
      const own = tab.minWidth > bounds.width ? { ...bounds, width: tab.minWidth } : bounds;
      if (!sameBounds(tab.bounds, own)) { tab.view.setBounds(own); tab.bounds = own; }
      if (tab.borderRadius !== 10) {
        try { tab.view.setBorderRadius(10); tab.borderRadius = 10; } catch {}
      }
      if (!tab.visible) { tab.view.setVisible(true); tab.visible = true; }
    } else if (keepCurrentOnMainHidden && tab.id === current.id) {
      attachToHost(tab, 'main');
      if (tab.visible) { tab.view.setVisible(false); tab.visible = false; }
    } else {
      ensureBgWindow();
      attachToHost(tab, 'bg');
      const own = { x: 0, y: 0, width: Math.max(BG_BOUNDS.width, tab.minWidth || 0), height: BG_BOUNDS.height };
      if (!sameBounds(tab.bounds, own)) { tab.view.setBounds(own); tab.bounds = own; }
      if (tab.borderRadius !== 0) {
        try { tab.view.setBorderRadius(0); tab.borderRadius = 0; } catch {}
      }
      const vis = needsCapture;
      if (tab.visible !== vis) { tab.view.setVisible(vis); tab.visible = vis; }
    }
  }
  if (mainUsable && current && frontTab !== current.id) {
    try { window.contentView.addChildView(current.view); } catch {}
    frontTab = current.id;
  } else if (!mainUsable) {
    frontTab = null;
  }
}

async function enableNetBodyCapture(tab) {
  if (tab.netBodiesEnabled) return;
  tab.netBodiesEnabled = true;
  const dbg = tab.view.webContents.debugger;
  await automation.cdp(tab, 'Network.enable', { maxResourceBufferSize: 2 * 1024 * 1024, maxTotalBufferSize: 10 * 1024 * 1024 });
  const pendingMeta = new Map();
  const onMsg = (_e, method, params) => {
    if (method === 'Network.responseReceived') {
      const mime = String(params.response?.mimeType || '');
      const type = String(params.type || '').toLowerCase();
      if ((type === 'xhr' || type === 'fetch' || /json|text/i.test(mime)) && !/\.(js|css|svg|html)(\?|$)/i.test(params.response?.url || '')) {
        pendingMeta.set(params.requestId, {
          t: Date.now(),
          url: safeUrl(params.response.url),
          status: params.response.status,
          type,
          mime
        });
        if (pendingMeta.size > 100) pendingMeta.delete(pendingMeta.keys().next().value);
      }
    } else if (method === 'Network.loadingFinished') {
      const meta = pendingMeta.get(params.requestId);
      if (!meta) return;
      pendingMeta.delete(params.requestId);
      dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId }).then(res => {
        if (!res || res.base64Encoded) return;
        const body = String(res.body || '').slice(0, 65536);
        tab.netBodies.push({ ...meta, body });
        if (tab.netBodies.length > MAX_NET_BODIES) tab.netBodies.splice(0, tab.netBodies.length - MAX_NET_BODIES);
      }).catch(() => {});
    }
  };
  dbg.on('message', onMsg);
  tab.view.webContents.once('destroyed', () => { try { dbg.removeListener('message', onMsg); } catch {} });
}

function configureSession(partition) {
  if (sessions.has(partition)) return;
  sessions.add(partition);
  const s = session.fromPartition(partition);
  s.setPermissionRequestHandler((_contents, permission, done) => done(permission === 'clipboard-sanitized-write'));
  s.on('will-download', (_event, item, webContents) => {
    const target = uniquePath(path.join(DATA, 'downloads'), item.getFilename());
    item.setSavePath(target);
    const originTab = (webContents ? tabsByWcId.get(webContents.id) : null) || null;
    const studio = originTab?.studio || partitionStudio(partition);
    const owner = (originTab && (tabLease(originTab.id)?.owner || originTab.lastOwner)) || lease(studio)?.owner || null;
    const record = { file: target, studio, owner, tabId: originTab?.id || null, url: safeUrl(item.getURL()), started: Date.now(), state: 'progressing' };
    downloadLog.push(record); activeDownloads.set(studio, (activeDownloads.get(studio) || 0) + 1); saveDownloadIndex();
    item.once('done', (_e, result) => {
      record.state = result; record.finished = Date.now();
      activeDownloads.set(studio, Math.max(0, (activeDownloads.get(studio) || 1) - 1)); saveDownloadIndex();
      assetsRevision++; publish();
      const payload = { file: target, name: path.basename(target), size: fs.existsSync(target) ? fs.statSync(target).size : 0, studio, owner, tabId: originTab?.id || null, state: result, finished: record.finished };
      if (result === 'completed') {
        sendNotification({ title: `Downloaded from ${studioName(studio)}`, body: payload.name, studio, category: 'downloads' });
      }
      for (let i = downloadWaiters.length - 1; i >= 0; i--) {
        if (downloadWaiters[i](payload)) downloadWaiters.splice(i, 1);
      }
    });
  });
  s.webRequest.onCompleted(details => {
    const originTab = tabsByWcId.get(details.webContentsId);
    if (!originTab) return;
    const entry = { t: Date.now(), method: details.method, status: details.statusCode, type: details.resourceType, url: safeUrl(details.url) };
    originTab.net.push(entry);
    if (originTab.net.length > MAX_NET) originTab.net.splice(0, originTab.net.length - MAX_NET);
    for (let i = netWaiters.length - 1; i >= 0; i--) {
      if (netWaiters[i](originTab, entry)) netWaiters.splice(i, 1);
    }
  });
}

function createTab(studio, url, opener, inherited = {}, opts = {}) {
  const partition = STUDIOS[studio]?.partition || 'persist:automato-test';
  configureSession(partition);
  const view = new WebContentsView({
    ...(inherited.webContents ? { webContents: inherited.webContents } : {}),
    webPreferences: { ...inherited.webPreferences, partition, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  const tab = {
    id: nextId++,
    studio,
    view,
    opener,
    generation: 0,
    error: null,
    crashed: false,
    capturing: false,
    lastUsed: Date.now(),
    host: null,
    lastOwner: opts.owner ? String(opts.owner) : null,
    net: [],
    netBodies: [],
    netBodiesEnabled: false,
    lastAuthState: 'unknown'
  };
  setTabCapture(tab, true);
  tabs.set(tab.id, tab);
  tabsByWcId.set(view.webContents.id, tab);
  if (opts.select !== false || !tabs.has(selected.get(studio))) selected.set(studio, tab.id);
  suspended.delete(studio);
  frontTab = null;

  const wc = view.webContents;
  wc.setWindowOpenHandler(details => {
    try {
      const parsed = new URL(details.url);
      if (!['https:', 'http:'].includes(parsed.protocol) && !(fixtureMode && details.url.startsWith('file:'))) return { action: 'deny' };
    } catch { return { action: 'deny' }; }
    return { action: 'allow', createWindow: options => { const child = createTab(studio, null, tab.id, options); return child.view.webContents; } };
  });
  wc.on('will-navigate', (event, navUrl) => {
    try {
      const parsed = new URL(navUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) && !(fixtureMode && navUrl.startsWith('file:'))) event.preventDefault();
    } catch { event.preventDefault(); }
  });
  wc.on('did-start-navigation', (_e, navUrl, _inPlace, mainFrame) => {
    if (mainFrame) {
      tab.generation++;
      tab.error = null;
      tab.crashed = false;
      automation.invalidate(tab);
      const auth = detectAuthState(navUrl);
      if (auth === 'signed_out' && tab.lastAuthState !== 'signed_out') {
        sendNotification({ title: `${studioName(studio)} needs sign-in`, body: 'Redirected to a login page. Click to open studio.', studio, category: 'authAlerts' });
      }
      tab.lastAuthState = auth;
    }
  });
  wc.on('input-event', () => touch(tab));
  for (const event of ['did-start-loading', 'did-stop-loading', 'page-title-updated', 'did-navigate-in-page']) {
    wc.on(event, () => publish());
  }
  wc.on('did-fail-load', (_e, code, description, _url, mainFrame) => {
    if (mainFrame && code !== -3) { tab.error = description; publish(); }
  });
  wc.on('render-process-gone', (_e, details) => {
    tab.crashed = true;
    tab.error = `Studio renderer stopped (${details.reason || 'crashed'})`;
    setTabCapture(tab, false);
    sendNotification({ title: `${studioName(studio)} crashed`, body: `${tab.error}. Will auto-reload on next use.`, studio, category: 'crashes' });
    publish(true);
  });
  wc.on('destroyed', () => {
    setTabCapture(tab, false);
    automation.invalidate(tab);
    tabs.delete(tab.id);
    tabsByWcId.delete(wc.id);
    tabLeases.delete(tab.id);
    if (selected.get(studio) === tab.id) {
      selected.set(studio, tabs.has(opener) ? opener : [...tabs.values()].filter(t => t.studio === studio).at(-1)?.id);
    }
    if (!quitting) { updateBounds(); publish(); }
  });

  if (opener) setImmediate(() => { updateBounds(); publish(); });
  else { updateBounds(); if (url) wc.loadURL(url).catch(() => {}); publish(); }
  return tab;
}

function switchStudio(id) {
  knownStudio(id);
  activeStudio = id;
  if (!tabs.has(selected.get(id))) {
    const saved = suspended.get(id);
    createTab(id, saved?.url || (id === 'test' ? pathToFileURL(path.join(__dirname, 'fixture.html')).href : STUDIOS[id].url));
  }
  touch(currentTab());
  updateBounds();
  publish(true);
  return state();
}

let assetsCache = { sig: '', items: [] };
function listAssets() {
  const assetsDir = path.join(DATA, 'assets');
  const downloadsDir = path.join(DATA, 'downloads');
  let sig = `${assetsRevision}|${downloadLog.length}`;
  try { sig += `|${fs.statSync(assetsDir).mtimeMs}|${fs.statSync(downloadsDir).mtimeMs}`; } catch {}
  if (assetsCache.sig === sig) return assetsCache.items;
  const byFile = new Map(downloadLog.map(record => [record.file, record]));
  const items = ['assets', 'downloads'].flatMap(source => fs.readdirSync(path.join(DATA, source), { withFileTypes: true }).filter(e => e.isFile()).map(e => {
    const file = path.join(DATA, source, e.name), stat = fs.statSync(file);
    const record = source === 'downloads' ? byFile.get(file) : null;
    const ext = path.extname(e.name).slice(1).toLowerCase();
    const kind = /^(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(ext) ? 'image' : (/^(mp4|mov|webm|mkv|m4v)$/.test(ext) ? 'video' : (/^(mp3|wav|m4a|ogg|flac)$/.test(ext) ? 'audio' : 'file'));
    return {
      name: e.name,
      path: file,
      url: `automato-asset://${source}/${encodeURIComponent(e.name)}`,
      source,
      kind,
      ext,
      size: stat.size,
      modified: stat.mtimeMs,
      ...(record ? { studio: record.studio, owner: record.owner, tabId: record.tabId || null, state: record.state } : {})
    };
  })).sort((a, b) => b.modified - a.modified);
  assetsCache = { sig, items };
  return items;
}

function approvedOutput(file) {
  if (!path.isAbsolute(file)) throw codedError('BAD_ARGS', 'Use an absolute output path');
  if (fs.existsSync(file)) throw codedError('BAD_ARGS', 'Output exists; choose a new path');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

async function capture(args) {
  const file = approvedOutput(path.resolve(args.path || uniquePath(path.join(DATA, 'previews'), 'capture.png')));
  const tab = args.shell ? null : await targetTab(args, { allowPeek: true });
  const wc = args.shell ? window.webContents : tab.view.webContents;

  const doCapture = async () => {
    let png, size, via = 'capturePage';
    let clipRect = null;
    if (!args.shell && (args.ref || args.selector)) {
      const target = await automation.resolveTarget(tab, args);
      await automation.cdp(tab, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: target.backendNodeId }).catch(() => {});
      clipRect = await automation.getBackendRect(tab, target.backendNodeId);
      if (!clipRect || clipRect.w <= 0 || clipRect.h <= 0) throw codedError('NOT_VISIBLE', 'Element is not visible for capture');
    }

    const limit = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('capture timed out')), ms))]);
    if (clipRect) {
      const shot = await limit(automation.cdp(tab, 'Page.captureScreenshot', {
        format: 'png',
        clip: { x: Math.max(0, clipRect.x), y: Math.max(0, clipRect.y), width: clipRect.w, height: clipRect.h, scale: 1 }
      }), 8000);
      png = Buffer.from(shot.data, 'base64');
      size = nativeImage.createFromBuffer(png).getSize();
      via = 'devtools-clip';
    } else {
      try {
        const image = await wc.capturePage();
        if (image.isEmpty()) throw new Error('The page has no rendered content yet; wait for loading to finish');
        png = image.toPNG(); size = image.getSize();
      } catch (error) {
        if (args.shell) throw error;
        for (let i = 0; i < 4 && !png; i++) {
          try { wc.invalidate(); } catch {}
          await new Promise(resolve => setTimeout(resolve, 400));
          try {
            const image = await limit(wc.capturePage(), 3000);
            if (!image.isEmpty()) { png = image.toPNG(); size = image.getSize(); via = 'capturePage-retry'; }
          } catch {}
        }
        if (!png) {
          try {
            if (!wc.debugger.isAttached()) {
              wc.debugger.attach('1.3');
              try { await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}
            }
            const shot = await limit(wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }), 8000);
            png = Buffer.from(shot.data, 'base64');
            size = nativeImage.createFromBuffer(png).getSize();
            via = 'devtools';
          } catch { throw codedError('CAPTURE_FAILED', error.message); }
        }
      }
    }
    await fs.promises.writeFile(file, png, { flag: 'wx' });
    return { path: file, width: size.width, height: size.height, bytes: png.length, via };
  };

  if (!args.shell && args.annotate) {
    return automation.withAnnotationOverlay(tab, doCapture);
  }
  return doCapture();
}

async function navigate(tab, url) {
  const wc = tab.view.webContents, before = wc.getURL(), target = validateUrl(url);
  try { await wc.loadURL(target); }
  catch (error) {
    if (!/ERR_ABORTED|\(-3\)/.test(error.message)) throw error;
    await waitLoaded(tab, 10000);
    const now = wc.getURL();
    if (!now || (now === before && now !== target)) throw codedError('NAV_ABORTED', error.message);
  }
}

async function waitFor(tab, args) {
  const wc = tab.view.webContents;
  const until = args.until || 'idle', value = args.value == null ? '' : String(args.value);
  const maxMs = until === 'download' ? 180000 : 60000;
  const ms = Math.min(maxMs, Math.max(500, (Number(args.timeout) || 20) * 1000));
  if (!['idle', 'download'].includes(until) && !value) throw codedError('BAD_ARGS', 'wait needs a value for ' + until);

  if (until === 'download') {
    const since = Number(args.since) || (Date.now() - 1000);
    const matches = rec => rec.state === 'completed' && rec.finished >= since && (rec.tabId === tab.id || (!rec.tabId && rec.studio === tab.studio && (!args.owner || rec.owner === args.owner)));
    const already = [...downloadLog].reverse().find(matches);
    if (already) return { ok: true, until, download: { file: already.file, name: path.basename(already.file), size: fs.existsSync(already.file) ? fs.statSync(already.file).size : 0, studio: already.studio, owner: already.owner, tabId: already.tabId || null, state: already.state, finished: already.finished } };
    return new Promise((resolve, reject) => {
      let done = false;
      const waiter = payload => {
        if (done || !matches(payload)) return false;
        done = true; clearTimeout(timer); resolve({ ok: true, until, download: payload }); return true;
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const idx = downloadWaiters.indexOf(waiter);
        if (idx >= 0) downloadWaiters.splice(idx, 1);
        reject(codedError('TIMEOUT', `Waited ${Math.round(ms / 1000)}s for download`));
      }, ms);
      downloadWaiters.push(waiter);
    });
  }

  if (until === 'network') {
    const since = Number(args.since) || (Date.now() - 1000);
    const needle = value.toLowerCase();
    const statusWant = args.status != null ? Number(args.status) : null;
    const matches = entry => entry.t >= since && entry.url.toLowerCase().includes(needle) && (statusWant == null || entry.status === statusWant);
    const existing = [...tab.net].reverse().find(matches);
    if (existing) return { ok: true, until, entry: existing };
    return new Promise((resolve, reject) => {
      let done = false;
      const waiter = (originTab, entry) => {
        if (done || originTab.id !== tab.id || !matches(entry)) return false;
        done = true; clearTimeout(timer); resolve({ ok: true, until, entry }); return true;
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const idx = netWaiters.indexOf(waiter);
        if (idx >= 0) netWaiters.splice(idx, 1);
        reject(codedError('TIMEOUT', `Waited ${Math.round(ms / 1000)}s for network "${value}"`));
      }, ms);
      netWaiters.push(waiter);
    });
  }

  if (['text', 'text-gone', 'selector', 'selector-gone'].includes(until)) {
    const ok = await automation.waitDomCondition(tab, until, value, ms);
    if (!ok) throw codedError('TIMEOUT', `Waited ${Math.round(ms / 1000)}s for ${until} "${value}"`);
    if (until === 'text' && args.inspect !== false) {
      const found = await automation.inspect(tab, { query: value, limit: 20 });
      return { ok: true, until, ...found };
    }
    return { ok: true, until, value, url: safeUrl(wc.getURL()) };
  }

  // Event-driven wait for idle / url-contains (resolves in <5ms instead of 120ms polling).
  const checkReady = () => {
    if (until === 'idle') return !wc.isLoading();
    if (until === 'url-contains') return wc.getURL().includes(value);
    return false;
  };
  if (checkReady()) return { ok: true, until, url: safeUrl(wc.getURL()) };
  return new Promise((resolve, reject) => {
    let done = false;
    const events = ['did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'did-fail-load'];
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(fallback);
      for (const ev of events) wc.removeListener(ev, onEvent);
    };
    const onEvent = () => {
      if (done) return;
      if (wc.isDestroyed()) {
        done = true;
        cleanup();
        reject(codedError('TAB_CRASHED', 'Tab closed while waiting'));
        return;
      }
      if (checkReady()) {
        done = true;
        cleanup();
        resolve({ ok: true, until, url: safeUrl(wc.getURL()) });
      }
    };
    for (const ev of events) wc.on(ev, onEvent);
    const fallback = setInterval(onEvent, 250);
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(codedError('TIMEOUT', `Waited ${Math.round(ms / 1000)}s for ${until}${value ? ' "' + value + '"' : ''}`));
    }, ms);
  });
}

async function queryNet(tab, args) {
  if (args.captureBodies || args.body) await enableNetBodyCapture(tab);
  const since = Number(args.since) || 0;
  const contains = args.contains ? String(args.contains).toLowerCase() : '';
  const type = args.type ? String(args.type).toLowerCase() : '';
  const limit = Math.min(MAX_NET, Math.max(1, Number(args.limit) || 50));
  const entries = tab.net
    .filter(e => e.t >= since && (!contains || e.url.toLowerCase().includes(contains)) && (!type || String(e.type).toLowerCase() === type))
    .slice(-limit);
  if (args.body) {
    const bodies = tab.netBodies
      .filter(e => e.t >= since && (!contains || e.url.toLowerCase().includes(contains)) && (!type || String(e.type).toLowerCase() === type))
      .slice(-Math.min(limit, MAX_NET_BODIES));
    return { tab: tab.id, studio: tab.studio, entries, bodies };
  }
  return { tab: tab.id, studio: tab.studio, entries };
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function checkUpdates(silent = false) {
  const checkedAt = Date.now();
  try {
    const resp = await net.fetch('https://api.github.com/repos/jokwa135/AuTomato/releases/latest', {
      headers: {
        'User-Agent': `AuTomato/${PKG_VERSION}`,
        Accept: 'application/vnd.github+json'
      }
    });
    if (resp.status === 404) {
      latestUpdateInfo = { currentVersion: PKG_VERSION, latestVersion: PKG_VERSION, updateAvailable: false, url: null, notes: '', checkedAt };
      publish(true);
      return latestUpdateInfo;
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const latestVersion = String(data.tag_name || '').replace(/^v/, '');
    const updateAvailable = Boolean(latestVersion && compareSemver(latestVersion, PKG_VERSION) > 0);
    latestUpdateInfo = { currentVersion: PKG_VERSION, latestVersion: latestVersion || PKG_VERSION, updateAvailable, url: data.html_url || null, notes: String(data.body || '').slice(0, 600), checkedAt };
    if (updateAvailable && !silent) {
      sendNotification({ title: `AuTomato ${latestVersion} available`, body: 'Click to view release details in Settings.', category: 'updates' });
    }
    publish(true);
    return latestUpdateInfo;
  } catch (err) {
    latestUpdateInfo = { currentVersion: PKG_VERSION, latestVersion: PKG_VERSION, updateAvailable: false, error: err.message, checkedAt };
    publish(true);
    return latestUpdateInfo;
  }
}

async function dispatchCore(command, args = {}, source = 'ui') {
  if (args.dryRun && !['status', 'inspect', 'assets', 'tabs', 'studios'].includes(command)) return { dryRun: true, command };
  if (source === 'bridge' && agentsPaused && MUTATING_BRIDGE_GUARD.has(command)) {
    throw codedError('AGENTS_PAUSED', 'Agents are paused by the user in AuTomato. Resume agents in the UI or call resume-agents.');
  }
  switch (command) {
    case 'status': return state();
    case 'studios': return state().studios;
    case 'studios-config': return Object.values(STUDIOS);
    case 'studio-save': {
      const existing = STUDIOS[String(args.id || '').toLowerCase()] || {};
      const clean = studioTools.sanitizeStudio(args, existing);
      STUDIOS[clean.id] = clean;
      studioTools.saveStudios(studiosFile, STUDIOS);
      if (clean.enabled === false && studioTabs(clean.id).length) {
        try { suspendStudio(clean.id, 'manual'); } catch {}
      }
      publish(true);
      return clean;
    }
    case 'studio-remove': {
      const id = String(args.id || '').toLowerCase();
      if (!STUDIOS[id]) throw codedError('BAD_ARGS', 'Unknown studio');
      if (STUDIOS[id].builtin) {
        STUDIOS[id].enabled = false;
      } else {
        try { suspendStudio(id, 'manual'); } catch {}
        delete STUDIOS[id];
      }
      studioTools.saveStudios(studiosFile, STUDIOS);
      if (activeStudio === id) activeStudio = firstEnabledStudio();
      publish(true);
      return { removed: id, studios: Object.values(STUDIOS) };
    }
    case 'studio-reorder': {
      const order = Array.isArray(args.order) ? args.order.map(v => String(v).toLowerCase()) : [];
      if (!order.length) throw codedError('BAD_ARGS', 'studio-reorder requires an order array');
      const next = {};
      for (const id of order) {
        if (STUDIOS[id] && !next[id]) next[id] = STUDIOS[id];
      }
      for (const [id, st] of Object.entries(STUDIOS)) {
        if (!next[id]) next[id] = st;
      }
      for (const key of Object.keys(STUDIOS)) delete STUDIOS[key];
      Object.assign(STUDIOS, next);
      studioTools.saveStudios(studiosFile, STUDIOS);
      publish(true);
      return { studios: Object.values(STUDIOS) };
    }
    case 'switch': return switchStudio(args.studio);
    case 'tabs': return state().tabs;
    case 'select-tab': { const tab = tabs.get(Number(args.id)); if (!tab) throw codedError('NO_TAB', 'Tab not found'); activeStudio = tab.studio; selected.set(tab.studio, tab.id); touch(tab); updateBounds(); publish(true); return state(); }
    case 'close-tab': { const tab = tabs.get(Number(args.id)); if (!tab) throw codedError('NO_TAB', 'Tab not found'); tab.view.webContents.close(); return { closed: tab.id }; }
    case 'ensure': { if (!args.studio) throw codedError('BAD_ARGS', 'ensure needs a studio'); const tab = await targetTab(args); return { tab: tab.id, studio: tab.studio, url: safeUrl(tab.view.webContents.getURL()), loading: tab.view.webContents.isLoading(), authState: detectAuthState(tab.view.webContents.getURL()) }; }
    case 'navigate': { const tab = await targetTab(args); await navigate(tab, args.url); return state(); }
    case 'reload': (await targetTab(args)).view.webContents.reload(); return { reloading: true };
    case 'back': { const history = (await targetTab(args)).view.webContents.navigationHistory; if (history.canGoBack()) history.goBack(); return { back: true }; }
    case 'forward': { const history = (await targetTab(args)).view.webContents.navigationHistory; if (history.canGoForward()) history.goForward(); return { forward: true }; }
    case 'devtools': {
      const tab = await targetTab(args, { allowPeek: true });
      const wc = tab.view.webContents;
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      else wc.openDevTools({ mode: 'detach' });
      return { open: wc.isDevToolsOpened() };
    }
    case 'wait': return waitFor(await targetTab(args), args);
    case 'type': {
      const tab = await targetTab(args);
      const text = String(args.text == null ? '' : args.text).slice(0, 2000);
      const delay = Math.max(0, Math.min(500, Number(args.delay) || 60));
      for (const ch of text) {
        await automation.cdp(tab, 'Input.insertText', { text: ch });
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      }
      return { typed: text.length };
    }
    case 'viewport': {
      const tab = await targetTab(args);
      tab.minWidth = Math.max(0, Math.min(3840, Math.round(Number(args.width) || 0)));
      updateBounds();
      await new Promise(resolve => setTimeout(resolve, 400));
      const b = tab.view.getBounds();
      return { minWidth: tab.minWidth, width: b.width, height: b.height };
    }
    case 'inspect': return automation.inspect(await targetTab(args, { allowPeek: true }), args);
    case 'dom': return automation.queryDom(await targetTab(args, { allowPeek: true }), args);
    case 'net': return queryNet(await targetTab(args, { allowPeek: true }), args);
    case 'images': {
      const tab = await targetTab(args, { allowPeek: true });
      const min = Math.max(0, Math.min(4000, Math.round(Number(args.min) || 0)));
      const { result } = await automation.cdp(tab, 'Runtime.evaluate', {
        expression: `JSON.stringify(Array.from(document.images).map(i => ({ src: i.currentSrc || i.src || '', w: i.naturalWidth, h: i.naturalHeight, alt: (i.alt || '').slice(0, 80) })).concat(Array.from(document.querySelectorAll('body *')).slice(0, 20000).map(e => { const m = /url\\(["']?(https?:[^"')]+)/.exec(getComputedStyle(e).backgroundImage || ''); if (!m) return null; const r = e.getBoundingClientRect(); return { src: m[1], w: Math.round(r.width), h: Math.round(r.height), alt: (e.getAttribute('aria-label') || '').slice(0, 80), bg: true }; }).filter(Boolean)).filter(i => /^https?:/.test(i.src) && i.w >= ${min} && i.h >= ${min}).slice(0, 800))`,
        returnByValue: true
      });
      return { url: safeUrl(tab.view.webContents.getURL()), images: JSON.parse((result && result.value) || '[]') };
    }
    case 'click': return automation.click(await actionTab(args), args);
    case 'hover': return automation.hover(await actionTab(args), args);
    case 'fill': return automation.fill(await actionTab(args), args, args.text);
    case 'press': {
      const keys = { Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46], ArrowDown: ['ArrowDown', 40], ArrowUp: ['ArrowUp', 38], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], Space: [' ', 32] };
      const [key, code] = keys[args.key] || (String(args.key).length === 1 ? [args.key, String(args.key).toUpperCase().charCodeAt(0)] : []);
      if (!key) throw codedError('BAD_ARGS', 'Use Enter, Tab, Escape, Backspace, Delete, Space, an Arrow key or a single character');
      const tab = await targetTab(args);
      await automation.cdp(tab, 'Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: code, modifiers: Number(args.modifiers) || 0 });
      await automation.cdp(tab, 'Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, modifiers: Number(args.modifiers) || 0 });
      return { pressed: key };
    }
    case 'scroll': {
      const tab = await targetTab(args), size = tab.view.getBounds();
      await automation.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: size.width / 2, y: size.height / 2, deltaX: 0, deltaY: Math.max(-3000, Math.min(3000, Number(args.delta) || 600)) });
      return { scrolled: true };
    }
    case 'upload': {
      const tab = await actionTab(args);
      const files = args.files.map(file => { const resolved = path.resolve(file); if (!fs.statSync(resolved).isFile()) throw codedError('BAD_ARGS', 'Upload requires files'); return resolved; });
      return automation.upload(tab, args, files);
    }
    case 'upload-picker': {
      const tab = await actionTab(args);
      if (!Array.isArray(args.files) || args.files.length !== 1) throw codedError('BAD_ARGS', 'Picker upload requires exactly one file');
      const files = args.files.map(file => { if (!path.isAbsolute(file)) throw codedError('BAD_ARGS', 'Use absolute file paths'); const resolved = path.resolve(file); if (!fs.statSync(resolved).isFile()) throw codedError('BAD_ARGS', 'Upload requires files'); return resolved; });
      return automation.uploadPicker(tab, args, files);
    }
    case 'new-tab': {
      knownStudio(args.studio);
      checkExclusive(args.studio, args.owner);
      const own = studioTabs(args.studio);
      if (own.length >= MAX_SHARED_TABS) throw codedError('STUDIO_LEASED', `${studioName(args.studio)} already has ${own.length} tabs open`, { retryAfter: 60 });
      const url = args.url ? validateUrl(args.url) : STUDIOS[args.studio].url;
      const tab = createTab(args.studio, url, null, {}, { select: !args.owner, owner: args.owner });
      if (args.owner) checkTabLease(tab, args.owner, args.ownerPid);
      await waitLoaded(tab, 20000);
      return { tab: tab.id, studio: tab.studio, url: safeUrl(tab.view.webContents.getURL()) };
    }
    case 'lease': {
      knownStudio(args.studio);
      if (!args.owner) throw codedError('BAD_ARGS', 'lease needs an owner');
      if (args.shared && STUDIOS[args.studio]?.shareable) {
        checkExclusive(args.studio, args.owner);
        const tab = await ensureTab(args.studio, args.owner);
        checkTabLease(tab, args.owner, args.ownerPid);
        return { ...studioInfo(args.studio), tab: tab.id, shared: true };
      }
      checkLease(args.studio, args.owner, args.ownerPid);
      return studioInfo(args.studio);
    }
    case 'release': {
      knownStudio(args.studio);
      const owner = String(args.owner || '');
      const force = Boolean(args.force);
      const held = lease(args.studio);
      let released = !!held && (force || held.owner === owner);
      if (released) leases.delete(args.studio);
      for (const tab of studioTabs(args.studio)) {
        const th = tabLease(tab.id);
        if (th && (force || th.owner === owner)) {
          tabLeases.delete(tab.id);
          released = true;
          if (args.close && studioTabs(args.studio).length > 1 && tab.id !== selected.get(args.studio)) {
            try { tab.view.webContents.close(); } catch {}
          }
        }
      }
      if (released) { publish(true); updateTrayMenu(); }
      return { released, ...studioInfo(args.studio) };
    }
    case 'release-all': {
      const count = leases.size + tabLeases.size;
      leases.clear();
      tabLeases.clear();
      publish(true);
      updateTrayMenu();
      return { releasedCount: count };
    }
    case 'pause-agents': {
      agentsPaused = true;
      publish(true);
      updateTrayMenu();
      return { agentsPaused };
    }
    case 'resume-agents': {
      agentsPaused = false;
      publish(true);
      updateTrayMenu();
      return { agentsPaused };
    }
    case 'activity': return activityLog.slice(-(Math.min(MAX_ACTIVITY, Number(args.limit) || 60)));
    case 'batch': {
      const steps = Array.isArray(args.steps) ? args.steps : [];
      if (!steps.length || steps.length > 50) throw codedError('BAD_ARGS', 'batch requires 1 to 50 steps');
      const stopOnError = args.stopOnError !== false;
      const results = [];
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i] || {};
        if (!step.command || step.command === 'batch') throw codedError('BAD_ARGS', `Invalid batch step ${i}`);
        const mergedArgs = {
          ...(args.studio && !step.args?.studio ? { studio: args.studio } : {}),
          ...(args.owner && !step.args?.owner ? { owner: args.owner } : {}),
          ...(args.ownerPid && !step.args?.ownerPid ? { ownerPid: args.ownerPid } : {}),
          ...(step.args || {})
        };
        try {
          const res = await dispatchCore(step.command, mergedArgs, source);
          results.push({ index: i, command: step.command, ok: true, result: res });
        } catch (err) {
          results.push({ index: i, command: step.command, ok: false, error: err.message, code: err.code || 'ERROR' });
          if (stopOnError) return { ok: false, failedAt: i, results };
        }
      }
      return { ok: true, results };
    }
    case 'notify': return sendNotification({ title: args.title, body: args.body, studio: args.studio, silent: args.silent, category: 'agentAlerts' });
    case 'notifications-settings': {
      if (Object.keys(args).length) {
        for (const key of Object.keys(notifSettings)) {
          if (typeof args[key] === 'boolean') notifSettings[key] = args[key];
        }
        fs.writeFileSync(notifFile, JSON.stringify(notifSettings, null, 2));
        publish(true);
      }
      return notifSettings;
    }
    case 'tray-settings': {
      if (Object.keys(args).length) {
        if (typeof args.closeToTray === 'boolean') traySettings.closeToTray = args.closeToTray;
        if (typeof args.enabled === 'boolean') traySettings.enabled = args.enabled;
        fs.writeFileSync(trayFile, JSON.stringify(traySettings, null, 2));
        if (traySettings.enabled) ensureTray();
        else if (tray) { tray.destroy(); tray = null; }
        publish(true);
      }
      return traySettings;
    }
    case 'check-updates': return checkUpdates(Boolean(args.silent));
    case 'suspend': return suspendStudio(args.studio, 'manual');
    case 'wake': { const tab = await targetTab({ studio: args.studio, owner: args.owner, ownerPid: args.ownerPid }); return { woke: tab.studio, tab: tab.id, url: safeUrl(tab.view.webContents.getURL()) }; }
    case 'suspend-settings': {
      if (Object.keys(args).length) {
        suspendSettings = normalizeSuspend(args, suspendSettings);
        fs.writeFileSync(suspendFile, JSON.stringify(suspendSettings));
        publish(true);
      }
      return suspendSettings;
    }
    case 'assets': return listAssets();
    case 'import': {
      const files = args.files || [];
      const imported = files.map(file => {
        if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) throw codedError('BAD_ARGS', 'Use absolute file paths');
        const target = uniquePath(path.join(DATA, 'assets'), path.basename(file));
        fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
        return target;
      });
      assetsRevision++;
      publish(true);
      return { imported };
    }
    case 'panels': { layout = normalizeLayout(args, layout); fs.writeFileSync(settingsFile, JSON.stringify(layout)); publish(true); return layout; }
    case 'appearance': {
      if (Object.keys(args).length) {
        appearance = args.reset ? { ...DEFAULT_APPEARANCE } : normalizeAppearance(args, appearance);
        fs.writeFileSync(appearanceFile, JSON.stringify(appearance));
        publish(true);
      }
      return appearance;
    }
    case 'appearance-window': {
      if (window && !window.isDestroyed() && fs.existsSync(path.join(__dirname, 'ui-dist', 'index.html'))) {
        window.webContents.send('automato:ui-action', { type: 'settings', tab: 'appearance' });
        return { opened: true };
      }
      openAppearance();
      return { opened: true };
    }
    case 'storage-window': {
      if (window && !window.isDestroyed() && fs.existsSync(path.join(__dirname, 'ui-dist', 'index.html'))) {
        window.webContents.send('automato:ui-action', { type: 'settings', tab: 'storage' });
        return { opened: true };
      }
      openAppearance('storage');
      return { opened: true };
    }
    case 'ui-action': {
      if (window && !window.isDestroyed()) window.webContents.send('automato:ui-action', args);
      return { ok: true };
    }
    case 'storage': return { dataDir: DATA, configured: !storage.setupRequired, launchOverride: storage.explicit, setup: !!setupWindow, hasExistingData: hadWorkspace, restartPending, recovery: storage.recovery || null };
    case 'screenshot': return capture(args);
    case 'overlay': {
      const next = Boolean(args.active);
      let snapshot = null;
      if (next && !modalOverlay) {
        try {
          const tab = currentTab();
          if (tab && !tab.view.webContents.isDestroyed() && !tab.crashed) {
            const img = await Promise.race([
              tab.view.webContents.capturePage(),
              new Promise(resolve => setTimeout(() => resolve(null), 1200))
            ]);
            if (img && !img.isEmpty()) snapshot = `data:image/jpeg;base64,${img.toJPEG(78).toString('base64')}`;
          }
        } catch {}
      }
      modalOverlay = next;
      updateBounds();
      return { active: modalOverlay, snapshot };
    }
    case 'window': {
      if (args.action === 'minimize') window.minimize();
      else if (args.action === 'restore') { if (window.isMinimized()) window.restore(); window.showInactive(); }
      else if (args.action === 'show') { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }
      else if (args.action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
      else if (args.action === 'close') window.close();
      return { ok: true };
    }
    case 'quit': quitting = true; setTimeout(() => app.quit(), 150); return { quitting: true };
    case 'test-state': {
      if (!fixtureMode || !assertTab().view.webContents.getURL().endsWith('fixture.html')) throw new Error('Only available in isolated test mode');
      return assertTab().view.webContents.executeJavaScript(`({ text: document.querySelector('#typed').textContent, result: document.querySelector('#result').textContent, attached: document.querySelector('#attached').textContent, scroll: scrollY, width: innerWidth, height: innerHeight })`);
    }
    case 'test-shell': {
      if (!fixtureMode) throw new Error('Only available in isolated test mode');
      return window.webContents.executeJavaScript(String(args.script || 'null'));
    }
    default: throw codedError('BAD_ARGS', 'Unknown command');
  }
}

async function dispatch(command, args = {}, source = 'ui') {
  const started = Date.now();
  try {
    const result = await dispatchCore(command, args, source);
    if (source === 'bridge' && !['activity'].includes(command)) {
      pushActivity({ id: nextActivityId++, ts: started, command, studio: args.studio || activeStudio, owner: args.owner || null, ok: true, ms: Date.now() - started });
    }
    return result;
  } catch (err) {
    if (source === 'bridge') {
      pushActivity({ id: nextActivityId++, ts: started, command, studio: args.studio || activeStudio, owner: args.owner || null, ok: false, ms: Date.now() - started, code: err.code || 'ERROR', error: String(err.message || '').slice(0, 140) });
    }
    throw err;
  }
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const activeCount = leases.size + tabLeases.size;
  const menu = Menu.buildFromTemplate([
    { label: 'Show AuTomato', click: () => { if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } } },
    { type: 'separator' },
    { label: `Active agent leases: ${activeCount}`, enabled: false },
    { label: agentsPaused ? 'Resume Agents' : 'Pause Agents', click: () => { agentsPaused = !agentsPaused; publish(true); updateTrayMenu(); } },
    { label: 'Release All Locks', enabled: activeCount > 0, click: () => { leases.clear(); tabLeases.clear(); publish(true); updateTrayMenu(); } },
    { type: 'separator' },
    { label: 'Quit AuTomato', click: () => { quitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(agentsPaused ? 'AuTomato (Agents Paused)' : `AuTomato (${activeCount} active leases)`);
}

function ensureTray() {
  if (fixtureMode || !traySettings.enabled || tray) return;
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'automato.png')).resize({ width: 16, height: 16 });
    tray = new Tray(icon);
    tray.on('double-click', () => {
      if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }
    });
    updateTrayMenu();
  } catch {}
}

function openAppearance(tab = 'appearance') {
  if (appearanceWindow && !appearanceWindow.isDestroyed()) {
    appearanceWindow.show(); appearanceWindow.focus();
    appearanceWindow.webContents.send('automato:settings-tab', tab);
    return;
  }
  appearanceWindow = new BrowserWindow({
    parent: window, width: 690, height: 735, minWidth: 590, minHeight: 680, frame: false,
    title: 'AuTomato Appearance',
    backgroundColor: themeTokens(appearance, nativeTheme.shouldUseDarkColors)['--paper'],
    icon: nativeImage.createFromPath(path.join(__dirname, 'assets/automato.png')),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  appearanceWindow.on('closed', () => { appearanceWindow = null; });
  appearanceWindow.loadFile(path.join(__dirname, 'appearance.html'), { query: { tab } });
}

function trusted(event) {
  if (event.sender !== window?.webContents && event.sender !== appearanceWindow?.webContents && event.sender !== setupWindow?.webContents) {
    throw new Error('Untrusted IPC sender');
  }
}

ipcMain.handle('automato:command', (event, command, args) => { trusted(event); return dispatch(command, args, 'ui'); });
ipcMain.handle('automato:appearance-close', event => { trusted(event); if (event.sender === appearanceWindow?.webContents) appearanceWindow.close(); });
ipcMain.handle('automato:storage-info', event => { trusted(event); return dispatch('storage', {}, 'ui'); });
ipcMain.handle('automato:storage-choose', async event => {
  trusted(event);
  if (storage.explicit) throw new Error('The data folder is set by AUTOMATO_DATA_DIR. Relaunch without that override to change it here.');
  const result = await dialog.showOpenDialog(setupWindow || appearanceWindow || window, { title: 'Choose your AuTomato data folder', defaultPath: DATA, properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : storage.recovery?.kind === 'location' || (setupWindow && !hadWorkspace) ? storageTools.validateRecoveryDestination(result.filePaths[0]) : storageTools.validateDestination(DATA, result.filePaths[0]);
});
ipcMain.handle('automato:storage-open', event => { trusted(event); return shell.openPath(DATA); });
ipcMain.handle('automato:storage-save', async (event, folder) => {
  trusted(event);
  if (storage.explicit || restartPending) throw new Error('The folder cannot be changed during this launch.');
  const restoring = storage.recovery?.kind === 'location' || (setupWindow && !hadWorkspace);
  const target = restoring ? storageTools.validateRecoveryDestination(folder) : storageTools.validateDestination(DATA, folder);
  if (!setupWindow) {
    const answer = await dialog.showMessageBox(appearanceWindow || window, { type: 'question', title: 'Restart and copy your workspace?', message: 'AuTomato will restart to use the new folder.', detail: 'Save any unfinished website work first. Sessions, assets, downloads and preferences will be copied after the app closes. The original folder is kept. Copying a large workspace may take a while before it reopens.', buttons: ['Cancel', 'Copy and restart'], defaultId: 0, cancelId: 0 });
    if (answer.response !== 1) return { canceled: true };
  }
  for (const partition of sessions) { const s = session.fromPartition(partition); s.flushStorageData(); await s.cookies.flushStore(); }
  const move = !restoring && target !== DATA && (hadWorkspace || !setupWindow);
  storageTools.saveConfig(storage.configDir, { dataDir: move ? DATA : target, ...(move ? { pendingMove: { source: DATA, target, pid: process.pid } } : {}) });
  restartPending = true;
  app.relaunch(); setImmediate(() => { quitting = true; app.quit(); });
  return { restarting: true };
});
ipcMain.handle('automato:storage-retry', event => {
  trusted(event);
  if (!setupWindow || storage.recovery?.kind !== 'transfer' || !storage.recovery.retryable || restartPending) throw new Error('No transfer is waiting for retry.');
  const pending = storage.config.pendingMove;
  storageTools.validateRoot(pending.target);
  storageTools.saveConfig(storage.configDir, { dataDir: DATA, pendingMove: { ...pending, pid: process.pid } });
  restartPending = true; app.relaunch(); setImmediate(() => { quitting = true; app.quit(); });
  return { restarting: true };
});
ipcMain.handle('automato:resize', async (event, action, token) => {
  if (event.sender !== window?.webContents) throw new Error('Untrusted IPC sender');
  if (action === 'begin') {
    resizeToken = token;
    let dataUrl = null;
    try {
      const tab = currentTab();
      if (tab && !tab.view.webContents.isDestroyed() && !tab.crashed) {
        const image = await Promise.race([
          tab.view.webContents.capturePage(),
          new Promise(resolve => setTimeout(() => resolve(null), 180))
        ]);
        if (resizeToken !== token) return null;
        if (image && !image.isEmpty()) {
          const sz = image.getSize();
          const targetW = Math.min(sz.width, Math.max(640, Math.round(surface.width || sz.width)));
          const fast = sz.width > targetW ? image.resize({ width: targetW, quality: 'good' }) : image;
          dataUrl = `data:image/jpeg;base64,${fast.toJPEG(72).toString('base64')}`;
        }
      }
    } catch {}
    if (resizeToken !== token) return null;
    resizing = true;
    updateBounds();
    return dataUrl;
  }
  if (action === 'end' && resizeToken === token) { resizeToken = 0; resizing = false; updateBounds(); }
  return null;
});
ipcMain.on('automato:bounds', (event, value) => {
  trusted(event);
  if (['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key]))) {
    surface = value;
    updateBounds();
  }
});
ipcMain.handle('automato:choose', async event => {
  trusted(event);
  const result = await dialog.showOpenDialog(window, { title: 'Add assets to AuTomato', properties: ['openFile', 'multiSelections'] });
  return result.canceled ? {} : dispatch('import', { files: result.filePaths }, 'ui');
});
ipcMain.handle('automato:attach', async (event, file) => {
  trusted(event);
  const tab = assertTab();
  if (!listAssets().some(asset => asset.path === file)) throw new Error('Select an asset from the shelf');
  const { root } = await automation.cdp(tab, 'DOM.getDocument', { depth: -1, pierce: true });
  const { nodeIds } = await automation.cdp(tab, 'DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  if (!nodeIds.length) throw new Error('No file upload control found on this page');
  let chosenId = nodeIds[0];
  if (nodeIds.length > 1) {
    const ext = path.extname(file).toLowerCase();
    const isImg = /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(ext);
    const isVid = /\.(mp4|mov|webm|mkv|m4v)$/.test(ext);
    const matched = [];
    for (const nid of nodeIds) {
      try {
        const { node } = await automation.cdp(tab, 'DOM.describeNode', { nodeId: nid, depth: 0 });
        const attrs = {};
        for (let i = 0; i < (node.attributes || []).length; i += 2) attrs[node.attributes[i]] = node.attributes[i + 1];
        const acc = String(attrs.accept || '').toLowerCase();
        if (!acc || acc.includes(ext) || (isImg && acc.includes('image')) || (isVid && acc.includes('video'))) matched.push(nid);
      } catch {}
    }
    if (matched.length === 1) chosenId = matched[0];
    else throw new Error('Multiple file inputs found; use the website upload button or CLI upload');
  }
  await automation.cdp(tab, 'DOM.setFileInputFiles', { nodeId: chosenId, files: [file] });
  return { attached: true };
});
ipcMain.handle('automato:folder', (event, type) => {
  trusted(event);
  if (!['assets', 'downloads'].includes(type)) throw new Error('Unknown folder');
  return shell.openPath(path.join(DATA, type));
});
ipcMain.handle('automato:open-external', (event, url) => {
  trusted(event);
  const safe = validateUrl(url);
  return shell.openExternal(safe);
});

function cleanupBridgeDiscovery() {
  try {
    const p = path.join(DATA, 'bridge.json');
    if (fs.existsSync(p)) {
      const info = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (info && info.pid === process.pid) fs.unlinkSync(p);
    }
  } catch {}
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const target = setupWindow || window;
    if (target && !target.isDestroyed()) {
      if (target.isMinimized()) target.restore();
      target.show();
      target.focus();
    }
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    // Serve local asset & download thumbnails safely to renderer.
    protocol.handle('automato-asset', (req) => {
      try {
        const parsed = new URL(req.url);
        const bucket = parsed.hostname;
        if (!['assets', 'downloads'].includes(bucket)) return new Response('Forbidden', { status: 403 });
        const fileName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
          return new Response('Bad Request', { status: 400 });
        }
        const rootDir = path.resolve(DATA, bucket);
        const target = path.resolve(rootDir, fileName);
        if (!target.startsWith(rootDir + path.sep) || !fs.existsSync(target)) return new Response('Not Found', { status: 404 });
        return net.fetch(pathToFileURL(target).href);
      } catch {
        return new Response('Error', { status: 500 });
      }
    });

    if (storage.setupRequired) {
      setupWindow = new BrowserWindow({
        width: 650, height: storage.recovery ? 610 : 490, minWidth: 550, minHeight: storage.recovery ? 550 : 440,
        frame: false, title: 'Welcome to AuTomato', backgroundColor: '#f6f1e7',
        icon: nativeImage.createFromPath(path.join(__dirname, 'assets/automato.png')),
        webPreferences: { preload: path.join(__dirname, 'preload.cjs'), partition: 'automato-setup', sandbox: true, contextIsolation: true, nodeIntegration: false }
      });
      setupWindow.on('closed', () => { setupWindow = null; });
      await setupWindow.loadFile(path.join(__dirname, 'storage-setup.html'));
      return;
    }

    window = new BrowserWindow({
      width: 1500, height: 960, minWidth: 900, minHeight: 600, title: 'AuTomato', frame: false,
      backgroundColor: themeTokens(appearance, nativeTheme.shouldUseDarkColors)['--paper'],
      icon: nativeImage.createFromPath(path.join(__dirname, 'assets', 'automato.png')),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    ensureBgWindow();
    ensureTray();

    const syncBounds = () => { updateBounds(); setTimeout(updateBounds, 100); };
    window.on('resize', updateBounds);
    for (const ev of ['minimize', 'restore', 'show', 'hide', 'maximize', 'unmaximize']) window.on(ev, syncBounds);
    window.on('blur', () => { if (resizing) { resizeToken = 0; resizing = false; updateBounds(); } });
    window.on('close', event => {
      if (!quitting && traySettings.enabled && traySettings.closeToTray && tray) {
        event.preventDefault();
        window.hide();
        updateBounds();
        return;
      }
      quitting = true;
      for (const tab of tabs.values()) if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
      if (bgWindow && !bgWindow.isDestroyed()) { bgWindow.destroy(); bgWindow = null; }
      if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
      bridge?.server.close();
      cleanupBridgeDiscovery();
    });

    const reactIndex = path.join(__dirname, 'ui-dist', 'index.html');
    if (fs.existsSync(reactIndex)) await window.loadFile(reactIndex);
    else await window.loadFile(path.join(__dirname, 'index.html'));

    switchStudio(activeStudio);
    bridge = await createBridge(DATA, (cmd, args) => dispatch(cmd, args, 'bridge'));
    setInterval(autoSuspend, 60000);
    setInterval(syncCaptureStates, 15000);
    if (!fixtureMode && notifSettings.updates) {
      setTimeout(() => { checkUpdates(true).catch(() => {}); }, 8000);
    }
  }).catch(error => { console.error(error.message); app.quit(); });
}

app.on('before-quit', () => {
  quitting = true;
  if (bgWindow && !bgWindow.isDestroyed()) { bgWindow.destroy(); bgWindow = null; }
  if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
  cleanupBridgeDiscovery();
});
app.on('window-all-closed', () => {
  if (!traySettings.closeToTray || quitting) app.quit();
});
