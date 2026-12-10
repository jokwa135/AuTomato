const crypto = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'checkbox', 'radio',
  'switch', 'slider', 'spinbutton', 'fileinput', 'treeitem'
]);

const CONTAINER_ROLES = new Set([
  'dialog', 'alertdialog', 'navigation', 'main', 'form', 'region',
  'tabpanel', 'toolbar', 'menu', 'menubar', 'banner', 'complementary', 'article'
]);

const LANDMARK_ROLES = new Set(['heading', ...CONTAINER_ROLES]);

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'file:' ? 'local:test' : url.origin + url.pathname;
  } catch {
    return '';
  }
}

function validateUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an http or https URL without embedded credentials');
  }
  return url.href;
}

function bridgeAddress(dataRoot) {
  const id = crypto.createHash('sha256').update(path.resolve(dataRoot) + os.userInfo().username).digest('hex').slice(0, 18);
  return process.platform === 'win32' ? `\\\\.\\pipe\\automato-${id}` : path.join(dataRoot, 'control.sock');
}

function buildContainerMap(nodes) {
  const byId = new Map();
  const parentOf = new Map();
  for (const node of nodes) {
    if (node.nodeId != null) byId.set(node.nodeId, node);
    if (Array.isArray(node.childIds)) {
      for (const cid of node.childIds) parentOf.set(cid, node.nodeId);
    }
  }
  return (nodeId) => {
    let cur = parentOf.get(nodeId);
    let depth = 0;
    while (cur != null && depth < 12) {
      const parent = byId.get(cur);
      if (!parent) break;
      const role = parent.role?.value;
      const name = (parent.name?.value || '').trim();
      if (role && CONTAINER_ROLES.has(role)) {
        return name ? `${role}:${name.slice(0, 48)}` : role;
      }
      cur = parentOf.get(cur);
      depth++;
    }
    return null;
  };
}

function compactAX(nodes, limit = 250, opts = {}) {
  const interactiveOnly = Boolean(opts.interactive);
  const includeContext = Boolean(opts.context);
  const findContainer = includeContext ? buildContainerMap(nodes) : null;
  const out = [];
  for (const node of nodes) {
    if (out.length >= limit) break;
    if (node.ignored) continue;
    const role = node.role?.value;
    if (!role || ['none', 'generic', 'InlineTextBox'].includes(role)) continue;
    if (interactiveOnly && !INTERACTIVE_ROLES.has(role) && !LANDMARK_ROLES.has(role)) continue;
    const name = node.name?.value || '';
    if (interactiveOnly && LANDMARK_ROLES.has(role) && !INTERACTIVE_ROLES.has(role) && !name.trim()) continue;
    const protectedValue = node.properties?.some(prop => prop.name === 'protected' && prop.value?.value);
    const states = node.properties?.length
      ? Object.fromEntries(
        node.properties
          .filter(prop => ['disabled', 'checked', 'expanded', 'focused', 'required', 'selected'].includes(prop.name))
          .map(prop => [prop.name, prop.value?.value])
      )
      : null;
    const container = findContainer ? findContainer(node.nodeId) : null;
    out.push({
      backendId: node.backendDOMNodeId,
      role,
      name,
      ...(node.value && !protectedValue && !/password/i.test(name) ? { value: String(node.value.value).slice(0, 500) } : {}),
      ...(states && Object.keys(states).length ? { states } : {}),
      ...(container ? { container } : {})
    });
  }
  return out;
}

// Machine-readable codes let agents branch on failures instead of parsing prose.
function errorCode(message = '') {
  if (/Stale element reference/i.test(message)) return 'STALE_REF';
  if (/not visible/i.test(message)) return 'NOT_VISIBLE';
  if (/No active website tab|Tab not found/i.test(message)) return 'NO_TAB';
  if (/timed out|timeout/i.test(message)) return 'TIMEOUT';
  if (/crashed/i.test(message)) return 'TAB_CRASHED';
  if (/paused/i.test(message)) return 'AGENTS_PAUSED';
  return 'ERROR';
}

function createBridge(dataRoot, dispatch) {
  const endpoint = bridgeAddress(dataRoot);
  if (process.platform !== 'win32' && fs.existsSync(endpoint)) {
    try { fs.unlinkSync(endpoint); } catch {}
  }
  const server = net.createServer(socket => {
    let buffer = '';
    let persistent = false;
    let queue = Promise.resolve();
    let closed = false;

    socket.setTimeout(120000, () => {
      if (!persistent) socket.destroy();
    });
    socket.on('error', () => { closed = true; });
    socket.on('close', () => { closed = true; });

    const processLine = (line) => {
      queue = queue.then(async () => {
        if (closed) return;
        let reqId;
        let keepAlive = persistent;
        try {
          const request = JSON.parse(line);
          reqId = request.id;
          if (request.persistent || request.keepAlive || reqId !== undefined) {
            persistent = true;
            keepAlive = true;
            socket.setTimeout(0);
          }
          const result = await dispatch(request.command, request.args || {});
          const payload = JSON.stringify({ ...(reqId !== undefined ? { id: reqId } : {}), ok: true, result }) + '\n';
          if (closed) return;
          if (keepAlive) socket.write(payload);
          else { closed = true; socket.end(payload); }
        } catch (error) {
          const payload = JSON.stringify({
            ...(reqId !== undefined ? { id: reqId } : {}),
            ok: false,
            error: error.message,
            code: error.code || errorCode(error.message),
            ...(error.retryAfter != null ? { retryAfter: error.retryAfter } : {}),
            ...(error.leasedBy ? { leasedBy: error.leasedBy } : {})
          }) + '\n';
          if (closed) return;
          if (keepAlive) socket.write(payload);
          else { closed = true; socket.end(payload); }
        }
      });
    };

    socket.on('data', chunk => {
      if (closed) return;
      buffer += chunk.toString('utf8');
      if (Buffer.byteLength(buffer) > 4 * 1024 * 1024) {
        closed = true;
        socket.destroy();
        return;
      }
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        processLine(line);
        if (!persistent) break;
      }
    });
  });

  const discovery = path.join(dataRoot, 'bridge.json');
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(endpoint, () => {
      if (process.platform !== 'win32') fs.chmodSync(endpoint, 0o600);
      fs.writeFileSync(discovery, JSON.stringify({ version: 2, persistent: true, endpoint, pid: process.pid }), { mode: 0o600 });
      resolve({ server, endpoint });
    });
  });
}

module.exports = { safeUrl, validateUrl, bridgeAddress, compactAX, errorCode, createBridge, INTERACTIVE_ROLES };
