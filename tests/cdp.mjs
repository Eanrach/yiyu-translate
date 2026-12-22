// Small zero-dependency Chrome DevTools Protocol client (Node >= 22 has WebSocket).

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class CDP {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (event) => reject(new Error(`CDP WebSocket error: ${event?.message || 'connect failed'}`)), { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      } catch {
        return;
      }
      if (msg.id !== undefined) {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) pending.reject(new Error(`${pending.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
        else pending.resolve(msg.result);
        return;
      }
      if (!msg.method) return;
      const handlers = this.listeners.get(msg.method);
      if (handlers) {
        for (const fn of [...handlers]) {
          try { fn(msg.params || {}, msg.sessionId); } catch { /* listener errors are not fatal */ }
        }
      }
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
    });
    return this;
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 30_000) {
    if (this.closed) return Promise.reject(new Error('CDP connection closed'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, method, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    await this.send('Page.enable', {}, sessionId);
    await this.send('Runtime.enable', {}, sessionId);
    await this.send('Log.enable', {}, sessionId).catch(() => {});
    return sessionId;
  }

  async createTarget(url = 'about:blank') {
    const { targetId } = await this.send('Target.createTarget', { url });
    const sessionId = await this.attach(targetId);
    return { targetId, sessionId };
  }

  async evaluate(sessionId, expression, { awaitPromise = true, timeoutMs = 30_000 } = {}) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    }, sessionId, timeoutMs);
    if (response.exceptionDetails) {
      const desc = response.exceptionDetails.exception?.description
        || response.exceptionDetails.text
        || 'evaluation failed';
      throw new Error(`Page evaluation failed: ${desc}`);
    }
    return response.result?.value;
  }

  async waitFor(sessionId, expression, { timeout = 15_000, interval = 120, label = 'condition' } = {}) {
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < timeout) {
      try {
        const value = await this.evaluate(sessionId, expression);
        if (value) return value;
        lastError = null;
      } catch (error) {
        lastError = error;
      }
      await delay(interval);
    }
    throw new Error(`Timed out waiting for ${label} after ${timeout}ms${lastError ? ` (${lastError.message})` : ''}`);
  }

  async navigate(sessionId, url, timeout = 15_000) {
    await this.send('Page.navigate', { url }, sessionId);
    await this.waitFor(
      sessionId,
      `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`,
      { timeout, label: `navigation to ${url}` },
    );
  }

  async screenshot(sessionId, filePath, { width, height, deviceScaleFactor = 1, clip, captureBeyondViewport = false } = {}) {
    if (width && height) {
      await this.send('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor, mobile: false,
      }, sessionId);
      await delay(150);
    }
    const params = { format: 'png', fromSurface: true, captureBeyondViewport };
    if (clip) params.clip = { ...clip, scale: clip.scale || 1 };
    const { data } = await this.send('Page.captureScreenshot', params, sessionId, 45_000);
    const fs = await import('node:fs');
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    return filePath;
  }

  async close() {
    if (this.closed) return;
    try { await this.send('Browser.close', {}, undefined, 5000); } catch { /* ignore */ }
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

export async function connectCdp(port) {
  const info = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
  const cdp = new CDP(info.webSocketDebuggerUrl);
  await cdp.connect();
  return cdp;
}

export async function listTargets(port) {
  return fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
}
