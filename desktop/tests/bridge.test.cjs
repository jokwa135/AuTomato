const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { safeUrl, compactAX, validateUrl, bridgeAddress, createBridge } = require('../bridge.cjs');
const { loadStudios, saveStudios, sanitizeStudio } = require('../studios.cjs');

test('status strips query strings and fragments', () => {
  assert.equal(safeUrl('https://example.com/page?token=secret#private'), 'https://example.com/page');
});

test('navigation permits web URLs and rejects executable/local schemes', () => {
  assert.equal(validateUrl('https://flow.google.com/'), 'https://flow.google.com/');
  for (const url of ['javascript:alert(1)', 'file:///C:/private', 'data:text/html,hello']) assert.throws(() => validateUrl(url));
});

test('compact accessibility output preserves actionable nodes and redacts password values', () => {
  const result = compactAX([
    { nodeId: '1', ignored: true, role: { value: 'none' } },
    { nodeId: '2', backendDOMNodeId: 20, role: { value: 'button' }, name: { value: 'Upload' } },
    { nodeId: '3', backendDOMNodeId: 21, role: { value: 'textbox' }, name: { value: 'Password' }, value: { value: 'private' }, properties: [{ name: 'protected', value: { value: true } }] }
  ], 10);
  assert.equal(result.length, 2);
  assert.equal(result[0].name, 'Upload');
  assert(!JSON.stringify(result).includes('private'));
});

test('compactAX interactive + context filters non-interactive text and attaches parent container', () => {
  const result = compactAX([
    { nodeId: 'd1', role: { value: 'dialog' }, name: { value: 'Export Video' }, childIds: ['p1', 'b1'] },
    { nodeId: 'p1', backendDOMNodeId: 10, role: { value: 'StaticText' }, name: { value: 'Helper blurb' } },
    { nodeId: 'b1', backendDOMNodeId: 11, role: { value: 'button' }, name: { value: 'Download' } }
  ], 20, { interactive: true, context: true });
  const btn = result.find(n => n.name === 'Download');
  assert.ok(btn);
  assert.equal(btn.container, 'dialog:Export Video');
  assert.equal(result.find(n => n.role === 'StaticText'), undefined);
});

test('bridge is a local OS pipe or socket, never a TCP listener', () => {
  assert(!bridgeAddress(path.resolve('fixture-workspace')).includes('://'));
});

test('bridge supports persistent NDJSON connections alongside one-shot clients', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automato-bridge-test-'));
  let calls = 0;
  const { server, endpoint } = await createBridge(dir, async (cmd, args) => {
    calls++;
    return { cmd, echo: args.n };
  });
  try {
    // Persistent connection: 2 requests over 1 socket
    await new Promise((resolve, reject) => {
      const sock = net.createConnection(endpoint);
      let buf = '';
      const responses = [];
      sock.on('error', reject);
      sock.on('data', chunk => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          responses.push(JSON.parse(buf.slice(0, idx)));
          buf = buf.slice(idx + 1);
          if (responses.length === 1) {
            sock.write(JSON.stringify({ id: 2, keepAlive: true, command: 'ping', args: { n: 2 } }) + '\n');
          } else if (responses.length === 2) {
            sock.end();
            assert.equal(responses[0].id, 1);
            assert.equal(responses[0].result.echo, 1);
            assert.equal(responses[1].id, 2);
            assert.equal(responses[1].result.echo, 2);
            resolve();
          }
        }
      });
      sock.write(JSON.stringify({ id: 1, keepAlive: true, command: 'ping', args: { n: 1 } }) + '\n');
    });
    assert.equal(calls, 2);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('studios.cjs validates and persists custom studios cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automato-studios-test-'));
  try {
    const loaded = loadStudios(dir);
    assert.ok(loaded.studios.higgsfield);
    assert.ok(loaded.studios.shop);
    const custom = sanitizeStudio({ id: 'custom-one', name: 'Custom One', url: 'https://example.com/' });
    loaded.studios[custom.id] = custom;
    saveStudios(loaded.file, loaded.studios);
    const reloaded = loadStudios(dir);
    assert.equal(reloaded.studios['custom-one'].name, 'Custom One');
    assert.throws(() => sanitizeStudio({ id: 'bad id!', name: 'Bad', url: 'https://example.com' }));
    assert.throws(() => sanitizeStudio({ id: 'badurl', name: 'Bad', url: 'javascript:alert(1)' }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
