const { compactAX, safeUrl, INTERACTIVE_ROLES } = require('./bridge.cjs');

let nextSnapshot = 1;
const MAX_SNAPSHOTS_PER_TAB = 3;

class PageAutomation {
  constructor() {
    this.references = new Map();       // ref -> { tab, backendNodeId, generation, snapshot }
    this.tabSnapshots = new Map();     // tabId -> [snapshotId, ...] ring buffer
  }

  async cdp(tab, method, args = {}) {
    const dbg = tab.view.webContents.debugger;
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      // Background studios lack OS focus; emulate focus so menus, popovers and key events behave as on screen.
      try { await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}
    }
    return dbg.sendCommand(method, args);
  }

  // Full invalidation on navigation or tab destruction.
  invalidate(tab) {
    this.tabSnapshots.delete(tab.id);
    for (const [ref, value] of this.references) {
      if (value.tab === tab) this.references.delete(ref);
    }
  }

  // Keep a small ring buffer of recent snapshots per tab so consecutive inspect/wait calls don't break live refs.
  beginSnapshot(tab) {
    const snapshot = nextSnapshot++;
    const list = this.tabSnapshots.get(tab.id) || [];
    list.push(snapshot);
    while (list.length > MAX_SNAPSHOTS_PER_TAB) {
      const evicted = list.shift();
      for (const [ref, value] of this.references) {
        if (value.tab === tab && value.snapshot === evicted) this.references.delete(ref);
      }
    }
    this.tabSnapshots.set(tab.id, list);
    return snapshot;
  }

  async resolveSelectorNodes(tab, selector, limit = 200) {
    const group = `automato-sel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const expr = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).slice(0, ${limit})`;
    const { result, exceptionDetails } = await this.cdp(tab, 'Runtime.evaluate', { expression: expr, objectGroup: group });
    if (exceptionDetails) {
      await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
      throw new Error(exceptionDetails.text || 'Invalid CSS selector');
    }
    try {
      const props = (await this.cdp(tab, 'Runtime.getProperties', { objectId: result.objectId, ownProperties: true })).result
        .filter(item => /^\d+$/.test(item.name) && item.value?.objectId)
        .sort((a, b) => Number(a.name) - Number(b.name));
      const nodes = [];
      // Resolve backendNodeIds concurrently in bounded batches instead of serial N+1 CDP round-trips.
      const BATCH = 24;
      for (let i = 0; i < props.length; i += BATCH) {
        const chunk = props.slice(i, i + BATCH);
        const described = await Promise.all(
          chunk.map(item =>
            this.cdp(tab, 'DOM.describeNode', { objectId: item.value.objectId, depth: 0 })
              .then(({ node }) => ({ backendNodeId: node.backendNodeId, objectId: item.value.objectId, node }))
          )
        );
        nodes.push(...described);
      }
      return { group, arrayObjectId: result.objectId, nodes };
    } catch (err) {
      await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
      throw err;
    }
  }

  async resolveTarget(tab, args = {}) {
    if (args.ref) {
      return this.resolve(tab, args.ref);
    }
    if (args.selector) {
      const selector = String(args.selector).trim();
      const nth = Math.max(0, Math.floor(Number(args.nth) || 0));
      const { group, nodes } = await this.resolveSelectorNodes(tab, selector, nth + 1);
      try {
        if (!nodes[nth]) throw new Error(`No element matched selector "${selector}" at index ${nth}`);
        return { tab, backendNodeId: nodes[nth].backendNodeId, generation: tab.generation };
      } finally {
        await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
      }
    }
    throw new Error('Provide an element ref or CSS selector');
  }

  async getBackendRect(tab, backendNodeId) {
    try {
      const { quads } = await this.cdp(tab, 'DOM.getContentQuads', { backendNodeId });
      if (!quads?.length) return null;
      const q = quads[0];
      const xs = [q[0], q[2], q[4], q[6]];
      const ys = [q[1], q[3], q[5], q[7]];
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      return { x: Math.round(minX), y: Math.round(minY), w: Math.round(maxX - minX), h: Math.round(maxY - minY) };
    } catch {
      return null;
    }
  }

  async scopeBackendIds(tab, selector) {
    const group = `automato-scope-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const expr = `document.querySelector(${JSON.stringify(selector)})`;
    const { result, exceptionDetails } = await this.cdp(tab, 'Runtime.evaluate', { expression: expr, objectGroup: group });
    if (exceptionDetails) {
      await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
      throw new Error(exceptionDetails.text || 'Invalid scope selector');
    }
    const allowed = new Set();
    try {
      if (result?.objectId) {
        // Single CDP call returns the entire subtree (including shadow roots) instead of N serial describeNode calls.
        const { node } = await this.cdp(tab, 'DOM.describeNode', { objectId: result.objectId, depth: -1, pierce: true });
        const stack = node ? [node] : [];
        while (stack.length) {
          const cur = stack.pop();
          if (cur.backendNodeId) allowed.add(cur.backendNodeId);
          if (Array.isArray(cur.children)) {
            for (const ch of cur.children) stack.push(ch);
          }
          if (Array.isArray(cur.shadowRoots)) {
            for (const sr of cur.shadowRoots) stack.push(sr);
          }
          if (cur.contentDocument) stack.push(cur.contentDocument);
        }
      }
    } finally {
      await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
    }
    return allowed;
  }

  async inspect(tab, args = {}) {
    const snapshot = this.beginSnapshot(tab);
    const tree = await this.cdp(tab, 'Page.getFrameTree');
    const frames = [];
    const walk = node => {
      frames.push({ id: node.frame.id, url: safeUrl(node.frame.url) });
      (node.childFrames || []).forEach(walk);
    };
    walk(tree.frameTree);

    const nodes = [];
    const warnings = [];
    const limit = Math.min(1000, Math.max(10, Number(args.limit) || 250));
    const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
    const query = args.query ? String(args.query).toLowerCase() : '';
    const interactive = Boolean(args.interactive);
    const includeContext = args.context !== undefined ? Boolean(args.context) : interactive;
    const includeRects = Boolean(args.rects);

    let scopedIds = null;
    if (args.selector) {
      scopedIds = await this.scopeBackendIds(tab, String(args.selector));
      if (!scopedIds.size) {
        warnings.push(`Selector "${args.selector}" matched no elements.`);
      }
    }

    for (const frame of frames) {
      if (args.frame && frame.id !== args.frame) continue;
      if (scopedIds && frame.id !== frames[0]?.id) continue;
      try {
        const result = await this.cdp(tab, 'Accessibility.getFullAXTree', { frameId: frame.id });
        const rawCompacted = compactAX(
          result.nodes,
          (query || scopedIds) ? result.nodes.length : (1000 + offset),
          { interactive, context: includeContext }
        );
        const filtered = rawCompacted.filter(node => {
          if (scopedIds && (!node.backendId || !scopedIds.has(node.backendId))) return false;
          if (query && !`${node.role} ${node.name} ${node.container || ''}`.toLowerCase().includes(query)) return false;
          return true;
        }).slice(offset);

        const pendingRects = [];
        for (const node of filtered) {
          if (nodes.length >= limit) break;
          const ref = node.backendId ? `s${snapshot}e${nodes.length + 1}` : undefined;
          if (ref) this.references.set(ref, { tab, backendNodeId: node.backendId, generation: tab.generation, snapshot });
          const { backendId, ...publicNode } = node;
          const entry = { ref, frame: frame.id, ...publicNode };
          nodes.push(entry);
          if (includeRects && backendId) pendingRects.push({ entry, backendId });
        }
        if (pendingRects.length) {
          const BATCH = 24;
          for (let i = 0; i < pendingRects.length; i += BATCH) {
            const chunk = pendingRects.slice(i, i + BATCH);
            const rects = await Promise.all(chunk.map(item => this.getBackendRect(tab, item.backendId)));
            chunk.forEach((item, idx) => {
              if (rects[idx]) item.entry.rect = rects[idx];
            });
          }
        }
      } catch {
        warnings.push(`Frame ${frame.id} could not be inspected; use the native preview for this frame.`);
      }
    }

    // Upload widgets commonly hide their real input from the accessibility tree.
    if (!args.frame || args.frame === frames[0]?.id) {
      try {
        const group = `automato-files-${snapshot}`;
        const expr = args.selector
          ? `Array.from((document.querySelector(${JSON.stringify(String(args.selector))}) || document).querySelectorAll('input[type=file]'))`
          : "Array.from(document.querySelectorAll('input[type=file]'))";
        const { result } = await this.cdp(tab, 'Runtime.evaluate', { expression: expr, objectGroup: group });
        let inputs;
        try {
          inputs = (await this.cdp(tab, 'Runtime.getProperties', { objectId: result.objectId, ownProperties: true })).result
            .filter(item => /^\d+$/.test(item.name) && item.value?.objectId);
        } catch (error) {
          await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
          throw error;
        }
        const existing = new Set(
          [...this.references.values()]
            .filter(value => value.tab === tab && value.snapshot === snapshot)
            .map(value => value.backendNodeId)
        );
        try {
          for (const input of inputs) {
            if (nodes.length >= limit) break;
            const { node } = await this.cdp(tab, 'DOM.describeNode', { objectId: input.value.objectId, depth: 0 });
            if (existing.has(node.backendNodeId)) continue;
            const attributes = {};
            for (let i = 0; i < (node.attributes || []).length; i += 2) attributes[node.attributes[i]] = node.attributes[i + 1];
            const name = attributes['aria-label'] || attributes.name || attributes.id || 'File upload';
            if (query && !`fileinput upload ${name}`.toLowerCase().includes(query)) continue;
            const ref = `s${snapshot}e${nodes.length + 1}`;
            this.references.set(ref, { tab, backendNodeId: node.backendNodeId, generation: tab.generation, snapshot });
            nodes.push({
              ref,
              frame: frames[0].id,
              role: 'fileinput',
              name,
              accept: attributes.accept || '',
              multiple: 'multiple' in attributes,
              accessibilityHidden: true
            });
          }
        } finally {
          await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
        }
      } catch {
        warnings.push('Some file inputs could not be inspected.');
      }
    }

    return {
      tab: tab.id,
      snapshot,
      url: safeUrl(tab.view.webContents.getURL()),
      title: tab.view.webContents.getTitle(),
      frames,
      nodes,
      warnings
    };
  }

  // Query DOM elements by CSS selector AND mint clickable refs in a single metadata pass + batched describeNode.
  async queryDom(tab, args = {}) {
    const selector = String(args.selector || '').trim();
    if (!selector) throw new Error('dom needs a selector');
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
    const snapshot = this.beginSnapshot(tab);
    const { group, arrayObjectId, nodes } = await this.resolveSelectorNodes(tab, selector, limit);
    const items = [];
    try {
      if (nodes.length && arrayObjectId) {
        const metaResp = await this.cdp(tab, 'Runtime.callFunctionOn', {
          objectId: arrayObjectId,
          functionDeclaration: `function() {
            return this.map(el => {
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              const href = el.getAttribute('href') || '';
              const src = el.currentSrc || el.getAttribute('src') || '';
              return {
                tag: el.tagName.toLowerCase(),
                text: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 200),
                ariaLabel: (el.getAttribute('aria-label') || '').slice(0, 120),
                role: el.getAttribute('role') || '',
                href: href ? (/^https?:/i.test(href) ? (() => { try { const u = new URL(href); return u.origin + u.pathname; } catch { return ''; } })() : href.slice(0, 200)) : '',
                src: /^https?:/i.test(src) ? src.slice(0, 500) : '',
                disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
                visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
                rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
              };
            });
          }`,
          returnByValue: true
        });
        const metas = Array.isArray(metaResp?.result?.value) ? metaResp.result.value : [];
        for (let i = 0; i < nodes.length; i++) {
          const info = metas[i];
          if (!info) continue;
          const ref = `s${snapshot}e${items.length + 1}`;
          this.references.set(ref, { tab, backendNodeId: nodes[i].backendNodeId, generation: tab.generation, snapshot });
          items.push({ ref, ...info });
        }
      }
    } finally {
      await this.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
    }
    return { tab: tab.id, snapshot, url: safeUrl(tab.view.webContents.getURL()), count: items.length, items };
  }

  // Event-driven MutationObserver wait inside the page: resolves in <20ms, survives full page navigations, and checks same-origin iframes.
  async waitDomCondition(tab, mode, value, timeoutMs) {
    const deadline = Date.now() + Math.max(100, Math.round(timeoutMs));
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return false;
      const expr = `new Promise((resolve) => {
        const mode = ${JSON.stringify(mode)};
        const needle = ${JSON.stringify(value)};
        const lower = needle.toLowerCase();
        const docs = () => {
          const list = [document];
          try {
            for (const f of document.querySelectorAll('iframe')) {
              try { if (f.contentDocument) list.push(f.contentDocument); } catch {}
            }
          } catch {}
          return list;
        };
        const check = () => {
          const allDocs = docs();
          if (mode === 'selector') return allDocs.some(d => Boolean(d.querySelector(needle)));
          if (mode === 'selector-gone') return allDocs.every(d => !d.querySelector(needle));
          const hasText = allDocs.some(d => {
            const txt = (d.body ? (d.body.innerText || d.body.textContent || '') : '').toLowerCase();
            return txt.includes(lower);
          });
          if (mode === 'text') return hasText;
          if (mode === 'text-gone') return !hasText;
          return false;
        };
        if (check()) return resolve(true);
        let done = false;
        let queued = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          try { obs.disconnect(); } catch {}
          clearTimeout(timer);
          clearInterval(fallback);
          resolve(ok);
        };
        const scheduleCheck = () => {
          if (done || queued) return;
          queued = true;
          Promise.resolve().then(() => {
            queued = false;
            if (!done && check()) finish(true);
          });
        };
        const obs = new MutationObserver(scheduleCheck);
        const root = document.documentElement || document;
        try { obs.observe(root, { childList: true, subtree: true, attributes: true, characterData: true }); } catch {}
        const fallback = setInterval(() => { if (check()) finish(true); }, 250);
        const timer = setTimeout(() => finish(false), ${Math.max(100, Math.round(remaining))});
      })`;
      try {
        const resp = await this.cdp(tab, 'Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
        if (resp?.exceptionDetails) {
          throw new Error(resp.exceptionDetails.text || 'Execution context error');
        }
        if (resp?.result?.value) return true;
        if (Date.now() >= deadline) return false;
        return false;
      } catch (err) {
        const msg = String(err?.message || err || '');
        const navigated = /Execution context was destroyed|Cannot find .*context|Inspected target navigated|Session closed|Execution context error/i.test(msg);
        if (!navigated || tab.view.webContents.isDestroyed() || Date.now() >= deadline) {
          throw err;
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(150, Math.max(25, deadline - Date.now()))));
      }
    }
  }

  // Set-of-Marks overlay: paints numbered badges over visible interactive controls before screenshot capture.
  async withAnnotationOverlay(tab, captureFn) {
    const inspected = await this.inspect(tab, { interactive: true, rects: true, limit: 120 });
    const marks = inspected.nodes
      .filter(n => n.ref && INTERACTIVE_ROLES.has(n.role) && n.rect && n.rect.w > 4 && n.rect.h > 4 && n.rect.x >= -2 && n.rect.y >= -2)
      .slice(0, 80)
      .map((n, idx) => ({ mark: idx + 1, ref: n.ref, role: n.role, name: n.name, rect: n.rect }));

    const overlayExpr = `(() => {
      const prev = document.getElementById('__automato_som_overlay');
      if (prev) prev.remove();
      const root = document.createElement('div');
      root.id = '__automato_som_overlay';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
      const items = ${JSON.stringify(marks)};
      for (const item of items) {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:' + item.rect.x + 'px;top:' + item.rect.y + 'px;width:' + item.rect.w + 'px;height:' + item.rect.h + 'px;border:1.5px solid #e8472d;box-sizing:border-box;background:rgba(232,71,45,0.06);';
        const tag = document.createElement('span');
        tag.textContent = String(item.mark);
        tag.style.cssText = 'position:absolute;top:-1px;left:-1px;background:#e8472d;color:#fff;font:700 10px/14px Segoe UI,sans-serif;padding:0 4px;border-radius:0 0 3px 0;';
        box.appendChild(tag);
        root.appendChild(box);
      }
      (document.body || document.documentElement).appendChild(root);
      return items.length;
    })()`;
    await this.cdp(tab, 'Runtime.evaluate', { expression: overlayExpr, returnByValue: true });
    await new Promise(resolve => setTimeout(resolve, 60));
    try {
      const shot = await captureFn();
      return { ...shot, snapshot: inspected.snapshot, annotations: marks };
    } finally {
      await this.cdp(tab, 'Runtime.evaluate', {
        expression: "(() => { const el = document.getElementById('__automato_som_overlay'); if (el) el.remove(); })()",
        returnByValue: true
      }).catch(() => {});
    }
  }

  resolve(tab, ref) {
    const value = this.references.get(ref);
    if (!value || value.tab !== tab || value.generation !== tab.generation) {
      throw new Error('Stale element reference. Inspect the current tab again.');
    }
    return value;
  }

  async nodeCall(tab, target, functionDeclaration, args = []) {
    const value = typeof target === 'string' ? this.resolve(tab, target) : target;
    const resolved = await this.cdp(tab, 'DOM.resolveNode', { backendNodeId: value.backendNodeId });
    const objectId = resolved.object.objectId;
    try {
      const response = await this.cdp(tab, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration,
        arguments: args.map(v => ({ value: v })),
        returnByValue: true,
        userGesture: true
      });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'Page action failed');
      return response.result.value;
    } finally {
      await this.cdp(tab, 'Runtime.releaseObject', { objectId }).catch(() => {});
    }
  }

  async hover(tab, refOrArgs) {
    const target = typeof refOrArgs === 'string'
      ? this.resolve(tab, refOrArgs)
      : await this.resolveTarget(tab, refOrArgs);
    await this.cdp(tab, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: target.backendNodeId });
    const { quads } = await this.cdp(tab, 'DOM.getContentQuads', { backendNodeId: target.backendNodeId });
    if (!quads?.length) throw new Error('Element is not visible; inspect again or scroll first');
    const q = quads[0], x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4;
    await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 5, y: y - 5 });
    await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    return { hovered: typeof refOrArgs === 'string' ? refOrArgs : (refOrArgs.ref || refOrArgs.selector) };
  }

  async click(tab, refOrArgs) {
    const target = typeof refOrArgs === 'string'
      ? this.resolve(tab, refOrArgs)
      : await this.resolveTarget(tab, refOrArgs);
    await this.cdp(tab, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: target.backendNodeId });
    const { quads } = await this.cdp(tab, 'DOM.getContentQuads', { backendNodeId: target.backendNodeId });
    if (!quads?.length) throw new Error('Element is not visible; inspect again or scroll first');
    const q = quads[0], x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4;
    await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    return { clicked: typeof refOrArgs === 'string' ? refOrArgs : (refOrArgs.ref || refOrArgs.selector) };
  }

  async fill(tab, refOrArgs, text) {
    const target = typeof refOrArgs === 'string'
      ? this.resolve(tab, refOrArgs)
      : await this.resolveTarget(tab, refOrArgs);
    const valid = await this.nodeCall(tab, target, `function() {
      if (!(this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement || this.isContentEditable)) return false;
      this.focus();
      if (this.isContentEditable) {
        const r = document.createRange(); r.selectNodeContents(this);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      } else this.select();
      return true;
    }`);
    if (!valid) throw new Error('Element is not a text field');
    await this.cdp(tab, 'Input.insertText', { text: String(text) });
    return { filled: typeof refOrArgs === 'string' ? refOrArgs : (refOrArgs.ref || refOrArgs.selector) };
  }

  async uploadPicker(tab, refOrArgs, files) {
    if (!Array.isArray(files) || files.length !== 1) throw new Error('Picker upload requires exactly one approved file');
    const target = typeof refOrArgs === 'string'
      ? this.resolve(tab, refOrArgs)
      : await this.resolveTarget(tab, refOrArgs);
    const dbg = tab.view.webContents.debugger;
    await this.cdp(tab, 'Page.enable');
    await this.cdp(tab, 'Page.setInterceptFileChooserDialog', { enabled: true });
    let timer, listener;
    const opened = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('No file chooser event from selected upload control')), 8000);
      listener = (_event, method, params) => { if (method === 'Page.fileChooserOpened') resolve(params); };
      dbg.on('message', listener);
    });
    try {
      await this.cdp(tab, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: target.backendNodeId });
      const { quads } = await this.cdp(tab, 'DOM.getContentQuads', { backendNodeId: target.backendNodeId });
      if (!quads?.length) throw new Error('Element is not visible; inspect again or scroll first');
      const q = quads[0], x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4;
      await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      const chooser = await opened;
      if (!chooser.backendNodeId) throw new Error('Chooser has no file-input backend node');
      const { node } = await this.cdp(tab, 'DOM.describeNode', { backendNodeId: chooser.backendNodeId });
      const attrs = node.attributes || [];
      if (node.nodeName !== 'INPUT' || !attrs.some((v, i) => i % 2 === 0 && v === 'type' && attrs[i + 1] === 'file')) {
        throw new Error('Chooser target is not a file input');
      }
      await this.cdp(tab, 'DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files });
      return { attached: files.length, mechanism: 'file-chooser-event', backendNodeId: chooser.backendNodeId, frameId: chooser.frameId };
    } finally {
      clearTimeout(timer);
      if (listener) dbg.removeListener('message', listener);
      await this.cdp(tab, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
    }
  }

  async upload(tab, refOrArgs, files) {
    const target = typeof refOrArgs === 'string'
      ? this.resolve(tab, refOrArgs)
      : await this.resolveTarget(tab, refOrArgs);
    const valid = await this.nodeCall(tab, target, "function() { return this instanceof HTMLInputElement && this.type === 'file'; }");
    if (!valid) throw new Error('Select a file input reference from inspect');
    await this.cdp(tab, 'DOM.setFileInputFiles', { backendNodeId: target.backendNodeId, files });
    return { attached: files.length };
  }
}

module.exports = { PageAutomation };
