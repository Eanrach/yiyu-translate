// Real-Chrome end-to-end test for 译域.
//
// Usage:  node tests/e2e.mjs
// It launches an isolated headless Chrome (not your profile), starts a local
// OpenAI-compatible mock server, loads the unpacked extension, and drives the
// popup + content script through a real page workflow.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

import { startMockServer } from './mock-server.mjs';
import { connectCdp, listTargets } from './cdp.mjs';
import { COMMENTS, FEED_ZH } from './mock-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, '.tmp');
const DOCS = path.join(ROOT, 'docs');
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CFT_LOCAL = path.join(TMP, 'cft', 'extracted', 'chrome-win64', 'chrome.exe');

const log = (...args) => console.log('[e2e]', ...args);

function chromePathForCurrentPlatform() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  // Official Chrome 137+ ignores --load-extension; Chrome for Testing still
  // supports it. tests/README.md explains how to fetch it.
  if (fs.existsSync(CFT_LOCAL)) return CFT_LOCAL;
  if (fs.existsSync(CHROME)) return CHROME;
  const candidates = [
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || CHROME;
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch { /* best effort */ }
}

function readOurExtensionId(profileDir) {
  try {
    const file = path.join(profileDir, 'Default', 'Secure Preferences');
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const settings = data?.extensions?.settings || {};
    const wanted = path.resolve(ROOT).toLowerCase();
    for (const [id, value] of Object.entries(settings)) {
      if (value?.path && path.resolve(value.path).toLowerCase() === wanted) return id;
    }
  } catch { /* retry while Chrome writes it */ }
  return null;
}

async function launchChrome(profileDir) {
  const executable = chromePathForCurrentPlatform();
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const stderrPath = path.join(TMP, 'e2e-chrome.log');
  const stderrFd = fs.openSync(stderrPath, 'w');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`,
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    '--window-size=1280,1000',
    '--lang=zh-CN',
    '--hide-scrollbars',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-default-apps',
    'about:blank',
  ];
  const child = spawn(executable, args, { stdio: ['ignore', 'ignore', stderrFd], windowsHide: true });
  let exited = false;
  child.once('exit', () => { exited = true; });
  const devToolsFile = path.join(profileDir, 'DevToolsActivePort');
  let port = null;
  for (let i = 0; i < 160; i += 1) {
    if (fs.existsSync(devToolsFile)) {
      const [first] = fs.readFileSync(devToolsFile, 'utf8').split(/\r?\n/);
      port = Number(first);
      if (port) break;
    }
    if (exited) {
      throw new Error(`Chrome exited early. See ${stderrPath}\n${fs.readFileSync(stderrPath, 'utf8').slice(-2500)}`);
    }
    await sleep(100);
  }
  if (!port) {
    killTree(child.pid);
    throw new Error(`Chrome DevTools port did not appear. See ${stderrPath}`);
  }
  return { child, port, stderrPath };
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(DOCS, { recursive: true });
  const mock = await startMockServer({ port: 0, latencyMs: 140 });
  log('mock server', mock.url);
  let chrome = null;
  let cdp = null;
  let popupSession = null;
  let popupTabId = null;
  let fixture = null;
  let fixtureTabId = null;
  try {
    chrome = await launchChrome(path.join(TMP, 'e2e-chrome-profile'));
    log('Chrome DevTools port', chrome.port);
    cdp = await connectCdp(chrome.port);

    let extId = null;
    for (let i = 0; i < 100 && !extId; i += 1) {
      extId = readOurExtensionId(path.join(TMP, 'e2e-chrome-profile'));
      if (!extId) await sleep(100);
    }
    assert.ok(extId, 'our unpacked extension should appear in the test profile');
    log('extension id', extId);
    const extensionBase = `chrome-extension://${extId}/popup.html`;

    // ---------------------------------------------------------------------
    // 1. Open fixture page, then the popup (explicit tabId keeps the popup
    //    testable inside a normal tab).
    // ---------------------------------------------------------------------
    fixture = await cdp.createTarget(`${mock.url}/biomed.html`);
    await cdp.waitFor(fixture.sessionId, `document.readyState === 'complete'`);
    await cdp.waitFor(fixture.sessionId, `!!document.getElementById('yiyu-overlay-root')`, { label: 'content script overlay' });
    await cdp.waitFor(fixture.sessionId, `document.documentElement.dataset.yyDisplay === 'bilingual'`);
    const originalTitleHtml = await cdp.evaluate(fixture.sessionId, `document.querySelector('h1').innerHTML`);
    const originalArticleText = await cdp.evaluate(fixture.sessionId, `document.querySelector('.article-body').innerText`);

    const popupTarget = await cdp.createTarget(`${extensionBase}`);
    popupSession = popupTarget.sessionId;
    await cdp.waitFor(popupSession, `document.readyState === 'complete' && !!document.getElementById('app')`);
    const tabInfo = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.startsWith('http://127.0.0.1')).map(t => ({ id: t.id, url: t.url })))()`);
    const biomedTab = tabInfo.find((t) => t.url.includes('/biomed.html'));
    assert.ok(biomedTab, 'fixture tab should be visible to the extension');
    fixtureTabId = biomedTab.id;
    await cdp.navigate(popupSession, `${extensionBase}?tabId=${fixtureTabId}`);
    await cdp.waitFor(popupSession, `document.readyState === 'complete' && !!document.getElementById('app')`);
    await cdp.waitFor(popupSession, `document.getElementById('onboarding').hidden === false`, { label: 'onboarding view' });
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('mainContent').hidden`), true);
    log('first-run onboarding visible');

    // Viewport exactly matches a real Chrome action popup (400 x 600 CSS px).
    await cdp.send('Page.bringToFront', {}, popupSession);
    const onboardingHeight = await cdp.evaluate(popupSession, `Math.ceil(document.getElementById('app').getBoundingClientRect().height)`);
    await cdp.screenshot(popupSession, path.join(DOCS, 'popup-onboarding.png'), {
      width: 400, height: 600, deviceScaleFactor: 2,
      clip: { x: 0, y: 0, width: 400, height: Math.min(600, Math.max(1, onboardingHeight)), scale: 1 },
    });

    // ---------------------------------------------------------------------
    // 2. Settings: custom endpoint, model, API key, test connection, save.
    // ---------------------------------------------------------------------
    await cdp.evaluate(popupSession, `document.getElementById('onboardingSetupBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('settingsView').hidden === false`);

    async function setField(id, value) {
      await cdp.evaluate(popupSession, `(() => {
        const el = document.getElementById(${JSON.stringify(id)});
        el.focus();
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value;
      })()`);
    }

    await setField('endpointInput', `${mock.url}/v1`);
    await setField('modelInput', 'mock-translator');
    await setField('apiKeyInput', 'sk-e2e-not-a-real-key');
    await cdp.evaluate(popupSession, `document.getElementById('testConnectionBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('settingsMessage').textContent.includes('连接成功')`, { label: 'connection test result', timeout: 8000 });
    const testMsg = await cdp.evaluate(popupSession, `document.getElementById('settingsMessage').textContent`);
    assert.match(testMsg, /连接成功.*\d+ ms/);
    log('connection test:', testMsg);
    assert.equal(mock.requests.filter((r) => r.kind === 'test').length, 1);
    await cdp.evaluate(popupSession, `document.getElementById('app').scrollTo(0, 0)`);
    await cdp.screenshot(popupSession, path.join(DOCS, 'popup-settings.png'), { width: 400, height: 600, deviceScaleFactor: 2 });

    await cdp.evaluate(popupSession, `document.getElementById('saveSettingsBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('settingsMessage').textContent.includes('设置已保存')`, { label: 'settings saved', timeout: 8000 });
    const savedCfg = await cdp.evaluate(popupSession, `(async () => (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1)()`);
    assert.equal(savedCfg.endpoint, `${mock.url}/v1/chat/completions`);
    assert.equal(savedCfg.model, 'mock-translator');
    assert.equal(savedCfg.targetLanguage, 'zh-CN');
    assert.equal(savedCfg.inputEnabled, true);
    assert.equal(savedCfg.outputEnabled, true);
    assert.equal(savedCfg.translationConcurrency, 4);
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('endpointInput').value`), `${mock.url}/v1/chat/completions`);
    await cdp.evaluate(popupSession, `document.getElementById('concurrencyInput').scrollIntoView({ block: 'center' })`);
    await sleep(250);
    await cdp.screenshot(popupSession, path.join(DOCS, 'popup-concurrency.png'), { width: 400, height: 600, deviceScaleFactor: 2 });
    log('configuration saved; endpoint normalized to /v1/chat/completions');

    await cdp.evaluate(popupSession, `document.getElementById('backToMainBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('onboarding').hidden === true && document.getElementById('mainContent').hidden === false`);
    await cdp.waitFor(popupSession, `document.getElementById('primaryLabel').textContent === '翻译此页'`, { label: 'main idle view' });
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('outputSwitch').getAttribute('aria-checked')`), 'true');
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('inputSwitch').getAttribute('aria-checked')`), 'true');
    assert.match(await cdp.evaluate(popupSession, `document.getElementById('briefCard').innerText`), /翻译前，先读懂页面/);
    mock.reset();
    log('reset mock request log before the translation flow');

    // ---------------------------------------------------------------------
    // 3. Manual translate: analysis request MUST precede translation calls.
    // ---------------------------------------------------------------------
    await cdp.evaluate(popupSession, `document.getElementById('primaryBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('briefCard').dataset.status === 'done'`, { label: 'translation done', timeout: 20_000 });
    await cdp.waitFor(fixture.sessionId, `document.querySelectorAll('.yy-translation').length > 10`, { label: 'translated DOM blocks' });
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('primaryLabel').textContent`), '还原原文');
    const seqAfterDone = mock.requests.filter((r) => r.kind === 'analysis' || r.kind === 'translation').map((r) => r.kind);
    assert.equal(seqAfterDone[0], 'analysis', 'page analysis must be the first LLM call');
    assert.ok(seqAfterDone.slice(1).every((k) => k === 'translation'), 'translations follow the analysis');
    assert.equal(seqAfterDone.filter((k) => k === 'analysis').length, 1);
    assert.ok(seqAfterDone.filter((k) => k === 'translation').length >= 1);
    const firstTranslationReq = mock.requests.find((r) => r.kind === 'translation');
    assert.match(firstTranslationReq.system, /免疫学/);
    assert.match(firstTranslationReq.system, /肠道微生物组/);
    assert.match(firstTranslationReq.system, /目标语言固定为 简体中文/);
    assert.ok(firstTranslationReq.blocks.length > 0);
    log('pipeline order verified:', seqAfterDone.join(' → '));

    const stateDone = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${fixtureTabId} })))()`);
    assert.equal(stateDone.state.status, 'done');
    assert.equal(stateDone.state.profile.domain.label, '免疫学');
    assert.equal(stateDone.state.profile.articleTitle, 'How the Gut Microbiome Trains the Human Immune System');
    assert.equal(stateDone.state.profile.sourceLanguage.code, 'en');
    assert.equal(stateDone.state.progress.percent, 100);
    assert.equal(stateDone.state.progress.done, stateDone.state.progress.total);
    assert.ok(stateDone.state.progress.total > 10);
    assert.equal(stateDone.config.configured, true);
    const briefText = await cdp.evaluate(popupSession, `document.getElementById('briefCard').innerText`);
    assert.match(briefText, /免疫学/);
    assert.match(briefText, /研究综述/);
    assert.match(briefText, /Helix Review/);
    assert.match(briefText, /How the Gut Microbiome Trains the Human Immune System/);
    assert.match(briefText, /英语 → 简体中文/);

    const domDone = await cdp.evaluate(fixture.sessionId, `(() => {
      const trs = [...document.querySelectorAll('.yy-translation')];
      const firstSource = document.querySelector('.yy-source');
      return {
        count: trs.length,
        sources: document.querySelectorAll('.yy-source').length,
        h1: document.querySelector('h1 .yy-translation')?.textContent || '',
        lead: document.querySelector('.article-body p .yy-translation')?.textContent || '',
        sourceDisplay: firstSource ? getComputedStyle(firstSource).display : '',
        translationDisplay: trs[0] ? getComputedStyle(trs[0]).display : '',
        commentTranslations: document.querySelectorAll('.comments .yy-translation').length,
        textareaValue: document.getElementById('comment').value,
        display: document.documentElement.dataset.yyDisplay,
      };
    })()`);
    assert.ok(domDone.count > 10);
    assert.equal(domDone.count, domDone.sources);
    assert.equal(domDone.h1, '肠道微生物组如何训练人体免疫系统');
    assert.match(domDone.lead, /^生活在人体肠道中的数万亿微生物/);
    assert.notEqual(domDone.sourceDisplay, 'none');
    assert.equal(domDone.translationDisplay, 'block');
    assert.equal(domDone.commentTranslations, 0);
    assert.equal(domDone.textareaValue, '');
    assert.equal(domDone.display, 'bilingual');
    log('bilingual DOM:', domDone.count, 'translated blocks');

    // Screenshot of translated popup.
    await cdp.send('Page.bringToFront', {}, popupSession);
    await cdp.evaluate(popupSession, `document.getElementById('app').scrollTop = 0`);
    await cdp.screenshot(popupSession, path.join(DOCS, 'popup-translated.png'), { width: 400, height: 600, deviceScaleFactor: 2 });

    // Screenshot of the bilingual article page (viewport clipped to the editorial top).
    const currentPopupTabId = await cdp.evaluate(popupSession, `chrome.tabs.getCurrent().then(t => t.id)`);
    await cdp.evaluate(popupSession, `chrome.tabs.update(${fixtureTabId}, { active: true })`);
    await sleep(250);
    await cdp.evaluate(fixture.sessionId, `window.scrollTo(0, 0)`);
    const articleClipHeight = await cdp.evaluate(fixture.sessionId, `(() => {
      const p = document.querySelectorAll('.article-body > p')[1];
      return p ? Math.ceil(p.getBoundingClientRect().bottom + window.scrollY + 30) : 1300;
    })()`);
    await cdp.screenshot(fixture.sessionId, path.join(DOCS, 'article-bilingual.png'), {
      width: 1280, height: 1000, deviceScaleFactor: 1,
      clip: { x: 0, y: 0, width: 1280, height: articleClipHeight, scale: 1 },
      captureBeyondViewport: true,
    });
    const fullPageHeight = await cdp.evaluate(fixture.sessionId, `Math.ceil(document.documentElement.scrollHeight)`);
    await cdp.screenshot(fixture.sessionId, path.join(TMP, 'article-bilingual-full.png'), {
      width: 1280, height: 1000, deviceScaleFactor: 1,
      clip: { x: 0, y: 0, width: 1280, height: Math.min(fullPageHeight, 7000), scale: 1 },
      captureBeyondViewport: true,
    });
    await cdp.evaluate(popupSession, `chrome.tabs.update(${currentPopupTabId}, { active: true })`);
    await sleep(150);
    void currentPopupTabId;

    // ---------------------------------------------------------------------
    // 4. Bilingual / translation-only mode toggle is instant and lossless.
    // ---------------------------------------------------------------------
    await cdp.send('Page.bringToFront', {}, popupSession);
    await cdp.evaluate(popupSession, `document.getElementById('modeTranslation').click()`);
    await cdp.waitFor(fixture.sessionId, `document.documentElement.dataset.yyDisplay === 'translation'`, { label: 'translation-only display' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `getComputedStyle(document.querySelector('.yy-source')).display`), 'none');
    assert.notEqual(await cdp.evaluate(fixture.sessionId, `getComputedStyle(document.querySelector('.yy-translation')).display`), 'none');
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('modeTranslation').getAttribute('aria-checked')`), 'true');
    await cdp.evaluate(popupSession, `document.getElementById('modeBilingual').click()`);
    await cdp.waitFor(fixture.sessionId, `document.documentElement.dataset.yyDisplay === 'bilingual'`, { label: 'bilingual display restored' });
    assert.notEqual(await cdp.evaluate(fixture.sessionId, `getComputedStyle(document.querySelector('.yy-source')).display`), 'none');
    assert.equal(mock.requests.filter((r) => r.kind === 'translation').length, seqAfterDone.filter((k) => k === 'translation').length, 'switching display mode must not call the LLM');
    log('display mode toggle works without extra model calls');

    // ---------------------------------------------------------------------
    // 5. Restore original exactly.
    // ---------------------------------------------------------------------
    await cdp.evaluate(popupSession, `document.getElementById('primaryBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('briefCard').dataset.status === 'idle'`, { label: 'restored idle state' });
    await cdp.waitFor(fixture.sessionId, `document.querySelectorAll('.yy-translation').length === 0 && document.querySelectorAll('.yy-source').length === 0`, { label: 'DOM restored' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.querySelector('h1').innerHTML`), originalTitleHtml);
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.querySelector('.article-body').innerText`), originalArticleText);
    assert.ok((await cdp.evaluate(fixture.sessionId, `document.getElementById('comment-form').innerText`)).includes('Join the discussion'));
    log('original DOM restored byte-for-byte (innerHTML / innerText match)');

    // ---------------------------------------------------------------------
    // 6. Output and input switches really gate their respective pipelines.
    // ---------------------------------------------------------------------
    await cdp.evaluate(popupSession, `document.getElementById('outputSwitch').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('primaryBtn').disabled === true && document.getElementById('primaryLabel').textContent === '网页翻译已关闭'`, { label: 'output switch off' });
    assert.equal(await cdp.evaluate(popupSession, `(async () => (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1.outputEnabled)()`), false);
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.querySelectorAll('.yy-translation').length`), 0);
    await cdp.evaluate(popupSession, `document.getElementById('outputSwitch').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('primaryBtn').disabled === false && document.getElementById('primaryLabel').textContent === '翻译此页'`, { label: 'output switch on' });
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('outputSwitch').getAttribute('aria-checked')`), 'true');

    await cdp.evaluate(popupSession, `document.getElementById('inputSwitch').click()`);
    await cdp.waitFor(popupSession, `(async () => { const c = (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1; const s = await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${fixtureTabId} }); return c.inputEnabled === false && s.state.editorCount === 0; })()`, { label: 'input switch off', timeout: 8000 });
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('inputSwitch').getAttribute('aria-checked')`), 'false');
    await cdp.evaluate(popupSession, `document.getElementById('inputSwitch').click()`);
    await cdp.waitFor(popupSession, `(async () => { const c = (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1; const s = await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${fixtureTabId} }); return c.inputEnabled === true && s.state.editorCount === 1; })()`, { label: 'input switch on', timeout: 8000 });
    log('output and input switches verified (including detected comment box count)');

    // ---------------------------------------------------------------------
    // 7. Target language select: saves, invalidates old profile, resets page.
    // ---------------------------------------------------------------------
    async function selectTarget(code) {
      await cdp.evaluate(popupSession, `(() => {
        const el = document.getElementById('targetSelect');
        el.value = ${JSON.stringify(code)};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await cdp.waitFor(popupSession, `(async () => (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1.targetLanguage === ${JSON.stringify(code)})()`, { label: `target ${code}` });
    }
    await selectTarget('ja');
    await cdp.waitFor(popupSession, `document.getElementById('outputDesc').textContent.includes('日本語')`, { label: 'target label update' });
    await selectTarget('zh-CN');
    await cdp.waitFor(popupSession, `document.getElementById('outputDesc').textContent.includes('简体中文')`, { label: 'target label restored' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.querySelectorAll('.yy-translation').length`), 0);
    log('target language selection saved (ja → zh-CN) and old state cleared');

    // Custom target language path.
    await cdp.evaluate(popupSession, `(() => { const el = document.getElementById('targetSelect'); el.value = '__custom__'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await cdp.waitFor(popupSession, `document.getElementById('customTargetRow').hidden === false`, { label: 'custom target input' });
    await setField('customTargetInput', '文言文');
    await cdp.waitFor(popupSession, `(async () => { const c = (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1; return c.targetLanguage === '__custom__' && c.customTarget === '文言文'; })()`, { label: 'custom target saved', timeout: 8000 });
    await sleep(350);
    await selectTarget('zh-CN');
    await cdp.waitFor(popupSession, `document.getElementById('customTargetRow').hidden === true`, { label: 'custom target row hidden' });
    log('custom target language (文言文) saved via UI and switched back to zh-CN');

    // ---------------------------------------------------------------------
    // 8. Comment back-translation: input preview, fill, and send interception.
    // ---------------------------------------------------------------------
    await cdp.evaluate(popupSession, `chrome.tabs.update(${fixtureTabId}, { active: true })`);
    await sleep(200);
    const inputRequestsStart = mock.requests.length;
    const draft1 = '这项研究对疫苗研发很有启发，期待后续临床试验。';
    const draft2 = '这个结果很有意思，能重复验证吗？';
    const expected1 = COMMENTS.get(draft1);
    const expected2 = COMMENTS.get(draft2);

    async function setCommentDraft(draft) {
      await cdp.evaluate(fixture.sessionId, `(() => {
        const el = document.getElementById('comment');
        el.scrollIntoView({ block: 'center' });
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(draft)});
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ${JSON.stringify(draft)} }));
        return el.value;
      })()`);
    }
    const overlayExpr = (js) => `(() => { const host = document.getElementById('yiyu-overlay-root'); const root = host && host.shadowRoot; if (!root) return null; ${js} })()`;
    await setCommentDraft(draft1);
    await cdp.waitFor(fixture.sessionId, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && root.getElementById('yy-pop-text').textContent === ${JSON.stringify(expected1)};
    `), { label: 'comment preview translation', timeout: 15_000 });
    const previewInfo = await cdp.evaluate(fixture.sessionId, overlayExpr(`
      return {
        target: root.getElementById('yy-pop-target').textContent,
        meta: root.getElementById('yy-pop-meta').textContent,
        useHidden: root.getElementById('yy-pop-use').hidden,
        text: root.getElementById('yy-pop-text').textContent,
      };
    `));
    assert.equal(previewInfo.text, expected1);
    assert.match(previewInfo.target, /英语/);
    assert.match(previewInfo.meta, /页面源语言/);
    assert.equal(previewInfo.useHidden, false);
    const inputSeq1 = mock.requests.slice(inputRequestsStart).filter((r) => r.kind === 'analysis' || r.kind === 'comment').map((r) => r.kind);
    assert.ok(inputSeq1.length >= 2);
    assert.equal(inputSeq1[0], 'analysis', 'comment translation must also analyse the page first when no brief is cached');
    assert.ok(inputSeq1.slice(1).every((k) => k === 'comment'));
    const commentReq = mock.requests.slice(inputRequestsStart).find((r) => r.kind === 'comment');
    assert.match(commentReq.system, /目标语言固定为页面源语言：英语（English）/);
    assert.equal(commentReq.draft, draft1);
    assert.equal(commentReq.messages.length, 2);
    log('comment preview uses page context; target is page source language (English)');
    await cdp.screenshot(fixture.sessionId, path.join(DOCS, 'comment-backtranslate.png'));

    await cdp.evaluate(fixture.sessionId, overlayExpr(`root.getElementById('yy-pop-use').click(); return true;`));
    await cdp.waitFor(fixture.sessionId, `document.getElementById('comment').value === ${JSON.stringify(expected1)}`);
    const appliedInfo = await cdp.evaluate(fixture.sessionId, overlayExpr(`
      return { text: root.getElementById('yy-pop-text').textContent, meta: root.getElementById('yy-pop-meta').textContent, sendHidden: root.getElementById('yy-pop-send').hidden };
    `));
    assert.equal(appliedInfo.text, expected1);
    assert.match(appliedInfo.meta, /已填入输入框/);
    assert.equal(appliedInfo.sendHidden, true);

    // Fresh draft → preview → click the site's own "Post comment" button.
    await setCommentDraft(draft2);
    await cdp.waitFor(fixture.sessionId, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && root.getElementById('yy-pop-text').textContent === ${JSON.stringify(expected2)};
    `), { label: 'second comment preview', timeout: 15_000 });
    await cdp.evaluate(fixture.sessionId, `document.getElementById('post-comment').click()`);
    await cdp.waitFor(fixture.sessionId, `document.getElementById('comment').value === ${JSON.stringify(expected2)}`, { label: 'comment draft auto-translated' });
    await cdp.waitFor(fixture.sessionId, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && !root.getElementById('yy-pop-send').hidden;
    `), { label: 'send confirmation card' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.getElementById('comment-count').textContent`), '2 responses');
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.getElementById('comment-list').children.length`), 2);
    const confirmMeta = await cdp.evaluate(fixture.sessionId, overlayExpr(`return root.getElementById('yy-pop-meta').textContent;`));
    assert.match(confirmMeta, /确认后才会发送/);
    log('first submit click intercepted, draft translated, nothing sent yet');

    await cdp.evaluate(fixture.sessionId, overlayExpr(`root.getElementById('yy-pop-send').click(); return true;`));
    await cdp.waitFor(fixture.sessionId, `document.getElementById('posted-comment-text')?.textContent === ${JSON.stringify(expected2)}`, { label: 'comment posted after confirmation' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.getElementById('comment-count').textContent`), '3 responses');
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.getElementById('comment').value`), '');
    assert.equal(await cdp.evaluate(fixture.sessionId, overlayExpr(`return root.getElementById('yy-popover').hidden;`)), true);
    log('comment confirmed and posted in the page source language');

    // Fast submit before the 0.9s preview debounce: the click itself starts the
    // translation immediately, then asks for confirmation instead of sending.
    const draft3 = '感谢分享，肠道菌群和免疫系统的关系确实值得深入研究。';
    const expected3 = COMMENTS.get(draft3);
    await cdp.evaluate(fixture.sessionId, `(() => {
      const el = document.getElementById('comment');
      el.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(draft3)});
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ${JSON.stringify(draft3)} }));
      document.getElementById('post-comment').click();
      return el.value;
    })()`);
    await cdp.waitFor(fixture.sessionId, `document.getElementById('comment').value === ${JSON.stringify(expected3)}`, { label: 'fast submit auto-fill', timeout: 15_000 });
    await cdp.waitFor(fixture.sessionId, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && !root.getElementById('yy-pop-send').hidden;
    `), { label: 'fast submit confirmation card' });
    assert.equal(await cdp.evaluate(fixture.sessionId, `document.getElementById('comment-count').textContent`), '3 responses');
    await cdp.evaluate(fixture.sessionId, overlayExpr(`root.getElementById('yy-pop-send').click(); return true;`));
    await cdp.waitFor(fixture.sessionId, `document.getElementById('comment-count').textContent === '4 responses' && document.getElementById('comment-list').innerText.includes(${JSON.stringify(expected3)})`, { label: 'fast-submit comment posted' });
    log('clicking send before preview finishes also translates, confirms, then posts');

    // Total model calls should contain exactly one analysis for this input-only phase.
    const inputSeqAll = mock.requests.slice(inputRequestsStart).map((r) => r.kind);
    assert.equal(inputSeqAll.filter((k) => k === 'analysis').length, 1);
    assert.equal(inputSeqAll.filter((k) => k === 'comment').length, 3);
    // Preview reuse on submit means the second comment is only sent once.
    assert.equal(inputSeqAll.filter((k) => k === 'comment').length, 3, 'clicking send should reuse the preview, not call the LLM again');

    // ---------------------------------------------------------------------
    // 9. Auto-translate switch in settings + automatic work on a new page.
    // ---------------------------------------------------------------------
    await cdp.send('Page.bringToFront', {}, popupSession);
    await cdp.evaluate(popupSession, `document.getElementById('openSettingsBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('settingsView').hidden === false`);
    await cdp.evaluate(popupSession, `document.getElementById('autoTranslateSwitch').click()`);
    assert.equal(await cdp.evaluate(popupSession, `document.getElementById('dirtyBadge').hidden`), false);
    await cdp.evaluate(popupSession, `document.getElementById('saveSettingsBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('settingsMessage').textContent.includes('设置已保存')`, { label: 'auto-translate setting saved', timeout: 8000 });
    assert.equal(await cdp.evaluate(popupSession, `(async () => (await chrome.storage.local.get('yiyu_config_v1')).yiyu_config_v1.autoTranslate)()`), true);
    await cdp.evaluate(popupSession, `document.getElementById('backToMainBtn').click()`);
    await cdp.waitFor(popupSession, `document.getElementById('mainContent').hidden === false`);

    // New tab loads with autoTranslate on. It must start without a button click.
    const autoPage = await cdp.createTarget(`${mock.url}/biomed.html?auto=1`);
    const autoSession = autoPage.sessionId;
    await cdp.waitFor(autoSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(autoSession, `document.querySelectorAll('.yy-translation').length > 10`, { label: 'auto translation after page load', timeout: 20_000 });
    assert.match(await cdp.evaluate(autoSession, `document.querySelector('h1 .yy-translation')?.textContent || ''`), /肠道微生物组/);
    log('autoTranslate works on a newly opened page without clicking the popup');

    // ---------------------------------------------------------------------
    // 10. Technical docs page: inline code is preserved as text, <pre> untouched.
    // ---------------------------------------------------------------------
    const docsAutoStartIndex = mock.requests.length;
    const docsPage = await cdp.createTarget(`${mock.url}/docs.html`);
    const docsSession = docsPage.sessionId;
    await cdp.waitFor(docsSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(docsSession, `document.querySelectorAll('.yy-translation').length > 8`, { label: 'docs auto translation', timeout: 20_000 });
    const docsInfo = await cdp.evaluate(docsSession, `(() => {
      const pre = document.querySelector('pre');
      const codeText = pre ? pre.textContent : '';
      const beforeWrappers = pre ? pre.querySelectorAll('.yy-source, .yy-translation').length : -1;
      const bodyParagraphs = [...document.querySelectorAll('.article-body p')];
      const inlineCodeParagraph = bodyParagraphs.find(p => p.querySelector('code'));
      return {
        h1: document.querySelector('h1 .yy-translation')?.textContent || '',
        preWrappers: beforeWrappers,
        preText: codeText,
        inlineText: inlineCodeParagraph?.querySelector('.yy-translation')?.textContent || '',
        inlineCodeCount: inlineCodeParagraph?.querySelectorAll('code').length || 0,
        inlineHref: inlineCodeParagraph?.querySelector('.yy-translation a[data-yy-link="true"]')?.getAttribute('href') || '',
        inlineLinkText: inlineCodeParagraph?.querySelector('.yy-translation a[data-yy-link="true"]')?.textContent || '',
        inlineSourceCode: [...(inlineCodeParagraph?.querySelectorAll('.yy-source code') || [])].map((code) => code.textContent),
        inlineTranslationCode: [...(inlineCodeParagraph?.querySelectorAll('.yy-translation code') || [])].map((code) => code.textContent),
        translations: document.querySelectorAll('.yy-translation').length,
      };
    })()`);
    assert.equal(docsInfo.h1, '构建稳健的 Chrome 扩展 Service Worker');
    assert.equal(docsInfo.preWrappers, 0);
    assert.match(docsInfo.preText, /chrome\.runtime\.onMessage\.addListener/);
    assert.match(docsInfo.inlineText, /sendResponse/);
    assert.match(docsInfo.inlineText, /true/);
    assert.ok(docsInfo.inlineCodeCount >= 1, 'original inline <code> is preserved in the bilingual source layer');
    assert.equal(docsInfo.inlineHref, 'https://developer.chrome.com/docs/extensions/reference/api/storage');
    assert.equal(docsInfo.inlineLinkText, '后台 Worker');
    assert.doesNotMatch(docsInfo.inlineText, /[⟦⟧]/, 'link markers must not leak into the visible translation');
    assert.deepEqual(docsInfo.inlineSourceCode, ['true', 'sendResponse']);
    assert.deepEqual(docsInfo.inlineTranslationCode, ['true', 'sendResponse'], 'inline code should be restored verbatim inside the translation');
    const docsReqs = mock.requests.slice(docsAutoStartIndex).filter((r) => r.kind === 'analysis' || r.kind === 'translation');
    assert.equal(docsReqs[0].kind, 'analysis');
    assert.ok(docsReqs.some((r) => r.kind === 'translation' && /浏览器扩展开发/.test(r.system)));
    log('technical docs translated; <pre> block untouched and inline code preserved');

    // Rich-text (contenteditable) comment box + custom div[role=button] send.
    const docsTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/docs.html'))?.id)()`);
    assert.ok(docsTabId, 'docs tab should be visible');
    await cdp.evaluate(popupSession, `chrome.tabs.update(${docsTabId}, { active: true })`);
    await sleep(200);
    const richDraft = '感谢分享，肠道菌群和免疫系统的关系确实值得深入研究。';
    const richExpected = COMMENTS.get(richDraft);
    await cdp.evaluate(docsSession, `(() => {
      const ed = document.getElementById('rich-comment');
      ed.scrollIntoView({ block: 'center' });
      ed.focus();
      ed.textContent = ${JSON.stringify(richDraft)};
      ed.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ${JSON.stringify(richDraft)} }));
      return ed.innerText;
    })()`);
    await cdp.waitFor(docsSession, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && root.getElementById('yy-pop-text').textContent === ${JSON.stringify(richExpected)};
    `), { label: 'contenteditable comment preview', timeout: 15_000 });
    await cdp.evaluate(docsSession, `document.getElementById('post-rich-comment').click()`);
    await cdp.waitFor(docsSession, `document.getElementById('rich-comment').innerText.trim() === ${JSON.stringify(richExpected)}`, { label: 'contenteditable auto-filled' });
    await cdp.waitFor(docsSession, overlayExpr(`
      const p = root.getElementById('yy-popover');
      return p && !p.hidden && !root.getElementById('yy-pop-send').hidden;
    `), { label: 'rich comment confirm button' });
    assert.equal(await cdp.evaluate(docsSession, `!!document.getElementById('posted-rich-comment')`), false);
    await cdp.evaluate(docsSession, overlayExpr(`root.getElementById('yy-pop-send').click(); return true;`));
    await cdp.waitFor(docsSession, `document.getElementById('posted-rich-comment')?.textContent === ${JSON.stringify(richExpected)}`, { label: 'rich comment posted after confirmation' });
    log('contenteditable comment box + div[role=button] submit verified');

    // ---------------------------------------------------------------------
    // Inline anchors survive translation in both partial and whole-block links.
    // ---------------------------------------------------------------------
    mock.setMode({ dropInlineMarkersOnce: true });
    const linksStart = mock.requests.length;
    const linksPage = await cdp.createTarget(`${mock.url}/links.html`);
    const linksSession = linksPage.sessionId;
    await cdp.waitFor(linksSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(linksSession, `document.querySelectorAll('#inline-links .yy-translation a[data-yy-link="true"]').length === 2 && !!document.querySelector('#whole-link .yy-translation a[data-yy-link="true"]')`, {
      label: 'links fixture translated with clickable anchors', timeout: 20_000,
    });
    const linksInfo = await cdp.evaluate(linksSession, `(() => {
      const inline = document.querySelector('#inline-links .yy-translation');
      const whole = document.querySelector('#whole-link .yy-translation');
      const wholeAnchor = whole?.querySelector('a[data-yy-link="true"]');
      return {
        inlineText: inline?.textContent || '',
        anchors: [...(inline?.querySelectorAll('a[data-yy-link="true"]') || [])].map((a) => ({
          href: a.getAttribute('href') || '',
          text: a.textContent || '',
        })),
        whole: wholeAnchor ? {
          href: wholeAnchor.getAttribute('href') || '',
          text: wholeAnchor.textContent || '',
          target: wholeAnchor.getAttribute('target') || '',
          rel: wholeAnchor.getAttribute('rel') || '',
          title: wholeAnchor.getAttribute('title') || '',
          className: wholeAnchor.className || '',
        } : null,
        leaksMarkers: /[⟦⟧]/.test(document.querySelector('main').textContent),
        sourceLinks: document.querySelectorAll('#inline-links .yy-source a, #whole-link .yy-source a').length,
        sourceLinkColor: getComputedStyle(document.querySelector('#inline-links .yy-source a')).color,
        translatedLinkColor: getComputedStyle(inline.querySelector('a[data-yy-link="true"]')).color,
        translatedWholeLinkColor: getComputedStyle(wholeAnchor).color,
      };
    })()`);
    assert.equal(linksInfo.inlineText, '继续之前，请先阅读完整指南和常见问题。');
    assert.deepEqual(linksInfo.anchors, [
      { href: 'https://example.test/guide', text: '完整指南' },
      { href: 'https://example.test/faq', text: '常见问题' },
    ]);
    assert.deepEqual(linksInfo.whole, {
      href: 'https://example.test/start',
      text: '从这份指南开始',
      target: '_blank',
      rel: 'noopener noreferrer',
      title: 'Start here',
      className: 'guide-link',
    });
    assert.equal(linksInfo.leaksMarkers, false);
    assert.equal(linksInfo.sourceLinks, 3);
    assert.equal(linksInfo.translatedLinkColor, linksInfo.sourceLinkColor, 'translated links must keep the source link color');
    assert.equal(linksInfo.translatedWholeLinkColor, linksInfo.sourceLinkColor, 'whole-block links must keep the source link color');
    const linkTranslationRequest = mock.requests.slice(linksStart).find((r) => r.kind === 'translation'
      && r.blocks.some((b) => /⟦YY\d{4,12}L1⟧[\s\S]*⟦\/YY\d{4,12}L1⟧/.test(b.text)));
    assert.ok(linkTranslationRequest, 'inline link markers should be sent to the translator');
    assert.ok(linkTranslationRequest.blocks.some((b) => /⟦YY\d{4,12}L2⟧/.test(b.text)));
    assert.match(linkTranslationRequest.system, /行内链接与保留标记/);
    const linkTranslationRequests = mock.requests.slice(linksStart).filter((r) => r.kind === 'translation');
    assert.ok(linkTranslationRequests.length >= 2, 'dropped link markers should trigger a marker-preserving retry');
    assert.ok(linkTranslationRequests.some((r) => r.messages?.some((m) => m.role === 'user'
      && m.content.includes('上一次回复没有完整保留源文本的行内标记'))), 'inline-marker retry should explain the dropped markers');
    log('inline links and whole-block links survive translation with hrefs and attributes preserved');

    // ---------------------------------------------------------------------
    // Low-value blocks are skipped; literals inside real prose are protected.
    // ---------------------------------------------------------------------
    const noiseStart = mock.requests.length;
    const noisePage = await cdp.createTarget(`${mock.url}/noise.html`);
    const noiseSession = noisePage.sessionId;
    await cdp.waitFor(noiseSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(noiseSession, `!!document.querySelector('#prose .yy-translation') && !!document.querySelector('#code-in-prose .yy-translation code[data-yy-literal="code"]') && !!document.querySelector('#url-link-in-prose .yy-translation a[data-yy-literal-link="true"]') && !!document.querySelector('#url-in-prose .yy-translation')`, {
      label: 'noise fixture: prose translated with protected literals', timeout: 20_000,
    });
    const noiseInfo = await cdp.evaluate(noiseSession, `(() => {
      const tr = (id) => document.getElementById(id)?.querySelector('.yy-translation');
      const codeHost = document.getElementById('code-in-prose');
      const urlLink = tr('url-link-in-prose')?.querySelector('a[data-yy-literal-link="true"]');
      return {
        prose: tr('prose')?.textContent || '',
        translatedIds: ['url-line', 'code-list', 'dom-example', 'single-label', 'single-code'].filter((id) => !!tr(id)),
        codeBefore: [...codeHost.querySelectorAll('.yy-source code')].map((n) => n.textContent),
        codeAfter: [...(tr('code-in-prose')?.querySelectorAll('code[data-yy-literal="code"]') || [])].map((n) => n.textContent),
        urlLinkHref: urlLink?.getAttribute('href') || '',
        urlLinkText: urlLink?.textContent || '',
        urlText: tr('url-in-prose')?.textContent || '',
        leakedMarkers: [...document.querySelectorAll('.yy-translation')].some((n) => /[⟦⟧]|YY\\d{4,}/.test(n.textContent)),
      };
    })()`);
    assert.equal(noiseInfo.prose, '这一段是普通正文，所以仍应作为完整句子翻译。');
    assert.deepEqual(noiseInfo.translatedIds, [], 'URL-only lines, code-token lists, code examples and lone labels should be skipped');
    assert.deepEqual(noiseInfo.codeBefore, ['chrome.storage.local']);
    assert.deepEqual(noiseInfo.codeAfter, ['chrome.storage.local']);
    assert.equal(noiseInfo.urlLinkHref, 'https://example.test/releases');
    assert.equal(noiseInfo.urlLinkText, 'https://example.test/releases');
    assert.match(noiseInfo.urlText, /https:\/\/example\.test\/releases/);
    assert.match(noiseInfo.urlText, /这个发布页面列出了/);
    assert.equal(noiseInfo.leakedMarkers, false);
    const noiseBlocks = mock.requests.slice(noiseStart).filter((r) => r.kind === 'translation').flatMap((r) => r.blocks || []);
    assert.ok(noiseBlocks.some((b) => /⟦YY\d+K\d+⟧chrome\.storage\.local⟦\//.test(b.text)), 'inline code should be wrapped in a keep marker for the translator');
    assert.ok(noiseBlocks.some((b) => /⟦YY\d+K\d+⟧https:\/\/example\.test\/releases⟦\//.test(b.text)), 'URL literals inside prose should be protected');
    assert.ok(!noiseBlocks.some((b) => /product_name|ambiguous_term|DOM 结构示例|发布包下载/.test(b.text)), 'filtered blocks must not be sent to the model');
    assert.ok(mock.requests.slice(noiseStart).filter((r) => r.kind === 'translation').some((r) => /保留标记/.test(r.system)));
    log('noise filter: skipped URL lines, code lists, code examples and lone labels; preserved inline code and URL literals in prose');

    // ---------------------------------------------------------------------
    // Re-open/reload the same page: the recent analyst cache should make the
    // second pass skip the analyst call while still translating the page.
    // ---------------------------------------------------------------------
    const cacheStart = mock.requests.length;
    const cacheUrl = `${mock.url}/docs.html?profilecache=1`;
    const cachePage = await cdp.createTarget(cacheUrl);
    const cacheSession = cachePage.sessionId;
    await cdp.waitFor(cacheSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(cacheSession, `document.querySelectorAll('.yy-translation').length > 8`, { label: 'profile-cache warm-up translation', timeout: 20_000 });
    const cacheTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/docs.html?profilecache=1'))?.id)()`);
    assert.ok(cacheTabId, 'profile-cache tab should be visible');
    let cacheState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${cacheTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        cacheState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(cacheState && cacheState.status === 'done', 'profile-cache warm-up should finish');
    const cacheWarmReqs = mock.requests.slice(cacheStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation');
    assert.equal(cacheWarmReqs.filter((r) => r.kind === 'analysis').length, 1);
    assert.ok(cacheWarmReqs.some((r) => r.kind === 'translation'));
    await sleep(300);
    const cacheReloadStart = mock.requests.length;
    await cdp.evaluate(cacheSession, `document.documentElement.dataset.yyCacheTest = 'before-reload'`);
    await cdp.send('Page.navigate', { url: cacheUrl }, cacheSession);
    await cdp.waitFor(cacheSession, `!document.documentElement.dataset.yyCacheTest && document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`, {
      label: 'profile-cache reload', timeout: 20_000,
    });
    await cdp.waitFor(cacheSession, `document.querySelectorAll('.yy-translation').length > 8`, { label: 'profile-cache translation after reload', timeout: 20_000 });
    const cacheReloadReqs = mock.requests.slice(cacheReloadStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation');
    assert.equal(cacheReloadReqs.filter((r) => r.kind === 'analysis').length, 0, 'same page reload should reuse the recent analyst profile');
    assert.ok(cacheReloadReqs.some((r) => r.kind === 'translation'), 'cached profile should still drive translation');
    log('same-page reload skips the analyst call via the short-lived profile cache');

    // ---------------------------------------------------------------------
    // 11. Feed page: per-post colloquial mode, group context and term research.
    // ---------------------------------------------------------------------
    const feedStart = mock.requests.length;
    const feedPage = await cdp.createTarget(`${mock.url}/feed.html`);
    const feedSession = feedPage.sessionId;
    await cdp.waitFor(feedSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const feedTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/feed.html'))?.id)()`);
    assert.ok(feedTabId, 'feed tab should be visible');
    let feedState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${feedTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        feedState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(feedState, 'feed page should reach a terminal state');
    assert.equal(feedState.status, 'done', JSON.stringify(feedState.error || {}));
    assert.equal(feedState.profile.contentMode, 'feed');
    assert.equal(feedState.profile.feed.groups.length, 4);
    assert.deepEqual(feedState.profile.feed.groups.map((g) => g.id), ['g1', 'g2', 'g3', 'g4']);
    assert.equal(feedState.profile.feed.groups[1].community, 'r/ChromeExtensions');
    assert.equal(feedState.profile.feed.groups[1].terminology[0].source, 'MV3');
    assert.equal(feedState.profile.feed.groups[1].terminology[0].officialTarget, 'Manifest V3');

    const feedInfo = await cdp.evaluate(feedSession, `(() => {
      const byCommunity = {};
      for (const card of document.querySelectorAll('.feed-card:not(.promoted)')) {
        byCommunity[card.dataset.community] = {
          title: card.querySelector('.post-title .yy-translation')?.textContent || '',
          body: card.querySelector('.post-body .yy-translation')?.textContent || '',
          count: card.querySelectorAll('.yy-translation').length,
        };
      }
      return {
        byCommunity,
        total: document.querySelectorAll('.yy-translation').length,
        promoted: document.querySelector('.promoted').querySelectorAll('.yy-translation').length,
        promotedTitle: document.querySelector('.promoted .post-title').textContent,
        titleLinks: [...document.querySelectorAll('.feed-card:not(.promoted) .post-title .yy-translation a[data-yy-link="true"]')].map((a) => a.getAttribute('href')),
        mode: document.documentElement.dataset.yyDisplay,
      };
    })()`);
    assert.equal(feedInfo.total, 8);
    assert.equal(feedInfo.promoted, 0);
    assert.equal(feedInfo.promotedTitle, 'Meet the new CloudWidget Pro');
    assert.equal(feedInfo.byCommunity['r/ProgrammerHumor'].title, FEED_ZH.get('When the code works on the first try'));
    assert.equal(feedInfo.byCommunity['r/ProgrammerHumor'].body, FEED_ZH.get('No errors. No warnings. Just vibes.'));
    assert.match(feedInfo.byCommunity['r/ChromeExtensions'].title, /MV3.*Service Worker/);
    assert.match(feedInfo.byCommunity['r/ChromeExtensions'].body, /chrome\.runtime\.onMessage/);
    assert.match(feedInfo.byCommunity['r/gaming'].title, /GG.*本命/);
    assert.match(feedInfo.byCommunity['r/gaming'].body, /削弱补丁/);
    assert.match(feedInfo.byCommunity['r/AskHistorians'].title, /中世纪/);
    assert.deepEqual(feedInfo.titleLinks.sort(), ['#p1', '#p2', '#p3', '#p4']);
    log('feed mode translated 4 posts with colloquial phrasing; promoted card skipped');

    const feedReqs = mock.requests.slice(feedStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation');
    const feedAnalyses = feedReqs.filter((r) => r.kind === 'analysis');
    const feedTrans = feedReqs.filter((r) => r.kind === 'translation');
    assert.equal(feedAnalyses.length, 1);
    assert.deepEqual(feedReqs.map((r) => r.kind).filter((k, i, arr) => i === 0 || arr[i - 1] !== k), ['analysis', 'translation']);
    const feedAnalysisUser = feedAnalyses[0].messages.find((m) => m.role === 'user').content;
    assert.match(feedAnalysisUser, /"isFeed"\s*:\s*true/);
    assert.match(feedAnalysisUser, /"id"\s*:\s*"g1"/);
    assert.match(feedAnalysisUser, /When the code works on the first try/);
    assert.match(feedAnalysisUser, /r\/ChromeExtensions/);
    assert.ok(feedTrans.length >= 4, 'each feed post group should be translated in its own request');
    for (const req of feedTrans) {
      assert.match(req.system, /当前内容类型：信息流/);
      assert.match(req.system, /口语化/);
      assert.match(req.system, /网感/);
      assert.match(req.system, /## 当前批次的帖子语境/);
      const groupIds = new Set(req.blocks.map((b) => b.groupId));
      assert.equal(groupIds.size, 1, 'a feed translation batch must never mix two posts');
      assert.ok([...groupIds][0], 'feed translation blocks need a groupId');
    }
    const g2Req = feedTrans.find((r) => r.blocks.some((b) => b.groupId === 'g2'));
    assert.ok(g2Req);
    assert.match(g2Req.system, /r\/ChromeExtensions/);
    assert.match(g2Req.system, /chrome\.runtime\.onMessage/);
    assert.match(g2Req.system, /官方译名：Manifest V3/);
    assert.match(g2Req.system, /社区常用：MV3/);
    assert.match(g2Req.system, /保持原文/);
    assert.match(g2Req.system, /浏览器扩展开发/);
    const g4Req = feedTrans.find((r) => r.blocks.some((b) => b.groupId === 'g4'));
    assert.ok(g4Req);
    assert.match(g4Req.system, /r\/gaming/);
    assert.match(g4Req.system, /社区常用：削弱/);
    assert.match(g4Req.system, /社区常用：本命/);
    const docsTransReq = docsReqs.find((r) => r.kind === 'translation');
    assert.match(docsTransReq.system, /当前内容类型：普通信息页/);
    assert.doesNotMatch(docsTransReq.system, /## 当前批次的帖子语境/);
    assert.doesNotMatch(docsTransReq.system, /当前内容类型：信息流/);
    log('feed prompt: analysis → per-post colloquial translation, isolated groups, official/community term research');

    await cdp.screenshot(feedSession, path.join(DOCS, 'feed-colloquial.png'), {
      width: 1180, height: 1000, deviceScaleFactor: 1,
      clip: { x: 0, y: 0, width: 1180, height: 1460, scale: 1 },
      captureBeyondViewport: true,
    });

    // ---------------------------------------------------------------------
    // 12. A feed with one dominant post still selects <main>, not one <article>.
    // ---------------------------------------------------------------------
    mock.setMode({ translationDelayMs: 400 });
    mock.resetMaxConcurrency();
    const dominantPage = await cdp.createTarget(`${mock.url}/feed.html?dominant=1`);
    const dominantSession = dominantPage.sessionId;
    await cdp.waitFor(dominantSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const dominantTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/feed.html?dominant=1'))?.id)()`);
    assert.ok(dominantTabId, 'dominant feed tab should be visible');
    let dominantState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${dominantTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        dominantState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(dominantState, 'dominant feed should reach a terminal state');
    assert.equal(dominantState.status, 'done', JSON.stringify(dominantState.error || {}));
    assert.equal(dominantState.profile.contentMode, 'feed');
    const dominantInfo = await cdp.evaluate(dominantSession, `(() => {
      const cards = [...document.querySelectorAll('.feed-card:not(.promoted)')];
      const lengths = cards.map((card) => {
        const clone = card.cloneNode(true);
        clone.querySelectorAll('.yy-translation').forEach((node) => node.remove());
        return clone.innerText.trim().length;
      });
      return {
        ratios: lengths.map((len) => len / lengths.reduce((a, b) => a + b, 0)),
        counts: cards.map((card) => card.querySelectorAll('.yy-translation').length),
        titles: cards.map((card) => card.querySelector('.post-title .yy-translation')?.textContent || ''),
        total: document.querySelectorAll('.yy-translation').length,
      };
    })()`);
    assert.ok(dominantInfo.ratios[0] > 0.55, `first card should dominate the feed (${dominantInfo.ratios[0]})`);
    assert.equal(dominantInfo.counts.length, 4);
    assert.ok(dominantInfo.counts.every((count) => count > 0), 'all four posts must be translated, including the smaller ones');
    assert.ok(dominantInfo.titles.every((title) => title.length > 0));
    assert.equal(dominantInfo.titles[0], FEED_ZH.get('When the code works on the first try'));
    assert.match(dominantInfo.titles[1], /MV3/);
    assert.match(dominantInfo.titles[2], /中世纪/);
    assert.match(dominantInfo.titles[3], /GG/);
    assert.equal(dominantInfo.total, dominantInfo.counts.reduce((a, b) => a + b, 0));
    assert.ok(dominantInfo.total >= 8);
    assert.ok(mock.maxActiveTranslations >= 3, `feed posts should translate concurrently (max active ${mock.maxActiveTranslations})`);
    mock.setMode({ translationDelayMs: 0 });
    log(`dominant first post no longer causes the rest of a feed to be skipped; max concurrent translations=${mock.maxActiveTranslations}`);

    // ---------------------------------------------------------------------
    // 13. Mixed target-language page: no analyst call; only foreign blocks are sent.
    // ---------------------------------------------------------------------
    const mixedStart = mock.requests.length;
    const mixedPage = await cdp.createTarget(`${mock.url}/mixed.html`);
    const mixedSession = mixedPage.sessionId;
    await cdp.waitFor(mixedSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const mixedTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/mixed.html'))?.id)()`);
    assert.ok(mixedTabId, 'mixed page tab should be visible');
    let mixedState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${mixedTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        mixedState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(mixedState, 'mixed page should reach a terminal state');
    assert.equal(mixedState.status, 'done', JSON.stringify(mixedState.error || {}));
    assert.equal(mixedState.profile.languageRoutingLocal, true);
    assert.equal(mixedState.languageDecision.primaryIsTarget, true);
    assert.equal(mixedState.languageDecision.decision, 'mixed_foreign_fragments');
    assert.equal(mixedState.languageDecision.local, true);
    assert.equal(mixedState.languageDecision.selectedBlocks, 3);
    assert.equal(mixedState.languageDecision.skippedBlocks, 7);
    assert.match(mixedState.notice, /页面主体已是简体中文.*仅翻译其中 3 个外语片段/);
    const mixedKinds = mock.requests.slice(mixedStart).map((r) => r.kind);
    assert.equal(mixedKinds.filter((k) => k === 'analysis').length, 0, 'no analyst LLM call should be made for a target-language-primary page');
    const mixedTrans = mock.requests.slice(mixedStart).filter((r) => r.kind === 'translation');
    assert.ok(mixedTrans.length >= 1);
    const mixedTexts = mixedTrans.flatMap((r) => r.blocks.map((b) => b.text));
    assert.deepEqual(mixedTexts, [
      '“A good API should be easy to use and hard to misuse.”',
      'From the community',
      'I tried this approach in my own extension and the result was much better than expected.',
    ]);
    const mixedDom = await cdp.evaluate(mixedSession, `(() => ({
      count: document.querySelectorAll('.yy-translation').length,
      quote: document.querySelector('blockquote .yy-translation')?.textContent || '',
      heading: [...document.querySelectorAll('h2 .yy-translation')].map((n) => n.textContent),
      body: [...document.querySelectorAll('p .yy-translation')].map((n) => n.textContent),
    }))()`);
    assert.equal(mixedDom.count, 3);
    assert.equal(mixedDom.quote, '“好的 API 应当易于使用，难以误用。”');
    assert.deepEqual(mixedDom.heading, ['来自社区的声音']);
    assert.deepEqual(mixedDom.body, ['我在自己的扩展里试过这个办法，效果比预期好得多。']);
    log('mixed Chinese page: local decision, zero analyst calls, only 3 English fragments translated');

    // ---------------------------------------------------------------------
    // 14. Already-target-language page: local decision, zero LLM calls.
    // ---------------------------------------------------------------------
    const zhStart = mock.requests.length;
    const zhPage = await cdp.createTarget(`${mock.url}/chinese.html`);
    const zhSession = zhPage.sessionId;
    await cdp.waitFor(zhSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    // Find tab id and wait for skipped status through the background state API.
    const tabsNow = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).filter(t => t.url && t.url.includes('/chinese.html')).map(t => t.id))()`);
    assert.ok(tabsNow.length >= 1);
    const zhTabId = tabsNow[0];
    let zhState = null;
    for (let i = 0; i < 150; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${zhTabId} })).state)()`);
      if (res && (res.status === 'skipped' || res.status === 'error' || res.status === 'done')) {
        zhState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(zhState, 'Chinese page should reach a terminal state');
    assert.equal(zhState.status, 'skipped');
    assert.equal(zhState.languageDecision.local, true);
    assert.equal(zhState.languageDecision.primaryIsTarget, true);
    assert.equal(zhState.languageDecision.decision, 'skip_same_language');
    assert.equal(zhState.languageDecision.selectedBlocks, 0);
    assert.match(zhState.notice, /本地语言检测.*未调用模型/);
    assert.equal(await cdp.evaluate(zhSession, `document.querySelectorAll('.yy-translation').length`), 0);
    const zhKinds = mock.requests.slice(zhStart).map((r) => r.kind);
    assert.equal(zhKinds.filter((k) => k === 'analysis' || k === 'translation').length, 0, 'same-language page must not call the LLM at all');
    log('pure Chinese page skipped locally with zero analysis/translation calls');

    // ---------------------------------------------------------------------
    // Discourse-style scroll updates: the post number in the URL changes via
    // history.replaceState, but it is the same topic and must not restore the
    // already-rendered translations.
    // ---------------------------------------------------------------------
    const discourseStart = mock.requests.length;
    const discoursePage = await cdp.createTarget(`${mock.url}/en/wow/t/fixture-topic/2423567`);
    const discourseSession = discoursePage.sessionId;
    await cdp.waitFor(discourseSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const discourseTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/en/wow/t/fixture-topic/2423567'))?.id)()`);
    assert.ok(discourseTabId, 'Discourse fixture tab should be visible');
    let discourseState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${discourseTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        discourseState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(discourseState, 'Discourse fixture should reach a terminal state');
    assert.equal(discourseState.status, 'done', JSON.stringify(discourseState.error || {}));
    assert.equal(discourseState.profile.contentMode, 'article');
    const discourseInfo = await cdp.evaluate(discourseSession, `({
      href: location.href,
      translations: document.querySelectorAll('.yy-translation').length,
      h1: document.querySelector('h1 .yy-translation')?.textContent || '',
    })`);
    assert.match(discourseInfo.h1, /肠道微生物组/);
    assert.ok(discourseInfo.translations >= 2);
    const discourseMarker = mock.requests.length;
    await cdp.evaluate(discourseSession, `history.replaceState({}, '', location.pathname + '/13')`);
    await sleep(3000);
    const discourseAfter = await cdp.evaluate(discourseSession, `({
      href: location.href,
      translations: document.querySelectorAll('.yy-translation').length,
      h1: document.querySelector('h1 .yy-translation')?.textContent || '',
    })`);
    assert.match(discourseAfter.href, /\/en\/wow\/t\/fixture-topic\/2423567\/13$/);
    assert.equal(discourseAfter.translations, discourseInfo.translations, 'post-number URL update must not restore translations');
    assert.equal(discourseAfter.h1, discourseInfo.h1);
    assert.equal(mock.requests.slice(discourseMarker).filter((r) => r.kind === 'analysis' || r.kind === 'translation').length, 0);
    const discourseUrlState = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${discourseTabId} })).state)()`);
    assert.equal(discourseUrlState.status, 'done', 'background state must survive the same-topic URL update');
    assert.equal(discourseUrlState.discourseSite, true);
    const discourseAddStart = mock.requests.length;
    await cdp.evaluate(discourseSession, `window.__addDiscoursePost()`);
    await cdp.waitFor(discourseSession, `document.querySelectorAll('.yy-translation').length > ${discourseInfo.translations}`, {
      label: 'newly rendered Discourse post translated', timeout: 12_000,
    });
    const discourseAdded = await cdp.evaluate(discourseSession, `({
      translations: document.querySelectorAll('.yy-translation').length,
      newPost: document.querySelector('#post_2 .yy-translation')?.textContent || '',
    })`);
    assert.equal(discourseAdded.translations, discourseInfo.translations + 1);
    assert.match(discourseAdded.newPost, /短链脂肪酸/);
    const discourseAddKinds = mock.requests.slice(discourseAddStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation').map((r) => r.kind);
    assert.equal(discourseAddKinds.filter((k) => k === 'analysis').length, 0);
    assert.equal(discourseAddKinds.filter((k) => k === 'translation').length, 1);
    let discourseMoreState = null;
    for (let i = 0; i < 120; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${discourseTabId} })).state)()`);
      if (res?.status === 'done' && res?.incremental === true) {
        discourseMoreState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(discourseMoreState, 'Discourse incremental state should complete');
    assert.equal(discourseMoreState.incrementalCount, 1);
    assert.match(discourseMoreState.notice, /页面动态加载的 1 段内容已自动补译/);
    log('Discourse post-number updates preserve translations; newly rendered posts translate incrementally');

    // Show the feed-mode badge in the popup as a deliverable screenshot.
    await cdp.navigate(popupSession, `${extensionBase}?tabId=${feedTabId}`);
    await cdp.waitFor(popupSession, `document.readyState === 'complete' && !!document.getElementById('app')`);
    await cdp.waitFor(popupSession, `document.getElementById('briefCard').dataset.status === 'done'`, { label: 'popup showing feed tab', timeout: 10_000 });
    await cdp.evaluate(popupSession, `document.getElementById('app').scrollTop = 0`);
    await cdp.screenshot(popupSession, path.join(DOCS, 'popup-feed.png'), { width: 400, height: 600, deviceScaleFactor: 2 });

    // ---------------------------------------------------------------------
    // 16. Infinite-scroll feed cards are translated incrementally. They must
    //     reuse the existing profile, never call the analyst again, and only
    //     send the newly added blocks.
    // ---------------------------------------------------------------------
    const moreStart = mock.requests.length;
    const newCardHtml = '<article class="feed-card" data-community="r/webdev" data-post-id="p5">'
      + '<header class="post-meta"><span class="avatar" aria-hidden="true">W</span>'
      + '<a class="community" href="#r-webdev">r/webdev</a><span class="sep">·</span>'
      + '<span>u/css_struggler</span><time datetime="2026-04-03T05:20:00Z">5h</time></header>'
      + '<h2 class="post-title"><a href="#p5">Why does CSS align everything except the thing I want?</a></h2>'
      + '<p class="post-body">I spent two hours centering a div and it still refuses to cooperate.</p>'
      + '<footer class="post-actions"><button type="button" aria-label="Upvote">▲ 923</button>'
      + '<button type="button" aria-label="Comment">💬 77</button>'
      + '<button type="button" aria-label="Share">↗ Share</button></footer></article>';
    await cdp.evaluate(feedSession, `(() => {
      const feed = document.getElementById('feed');
      const tpl = document.createElement('template');
      tpl.innerHTML = ${JSON.stringify(newCardHtml)};
      feed.appendChild(tpl.content.firstElementChild);
      return true;
    })()`);
    await cdp.waitFor(feedSession, `!!document.querySelector('[data-post-id="p5"] .post-title .yy-translation') && !!document.querySelector('[data-post-id="p5"] .post-body .yy-translation')`, {
      label: 'incremental translation of newly scrolled feed card', timeout: 20_000, interval: 150,
    });
    const incrementalInfo = await cdp.evaluate(feedSession, `(() => ({
      title: document.querySelector('[data-post-id="p5"] .post-title .yy-translation')?.textContent || '',
      body: document.querySelector('[data-post-id="p5"] .post-body .yy-translation')?.textContent || '',
      total: document.querySelectorAll('.yy-translation').length,
      p5Count: document.querySelectorAll('[data-post-id="p5"] .yy-translation').length,
    }))()`);
    assert.equal(incrementalInfo.title, FEED_ZH.get('Why does CSS align everything except the thing I want?'));
    assert.equal(incrementalInfo.body, FEED_ZH.get('I spent two hours centering a div and it still refuses to cooperate.'));
    assert.equal(incrementalInfo.p5Count, 2);
    assert.equal(incrementalInfo.total, 10, 'the 8 initial blocks plus 2 new blocks should be translated');
    const moreReqs = mock.requests.slice(moreStart);
    assert.equal(moreReqs.filter((r) => r.kind === 'analysis').length, 0, 'scrolling must not re-run the analyst');
    const moreTrans = moreReqs.filter((r) => r.kind === 'translation');
    assert.equal(moreTrans.length, 1);
    assert.match(moreTrans[0].system, /r\/webdev/);
    assert.equal(new Set(moreTrans[0].blocks.map((b) => b.groupId)).size, 1);
    assert.notEqual([...new Set(moreTrans[0].blocks.map((b) => b.groupId))][0], 'g1', 'the new card must get its own stable group id, not reuse an analyst group');
    const moreState = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${feedTabId} })).state)()`);
    assert.equal(moreState.status, 'done');
    assert.equal(moreState.incremental, true);
    assert.equal(moreState.incrementalCount, 2);
    assert.equal(moreState.progress.done, moreState.progress.total);
    assert.match(moreState.notice, /滚动新加载的 2 段内容已自动补译/);
    await cdp.screenshot(feedSession, path.join(DOCS, 'feed-incremental.png'), {
      width: 1180, height: 1000, deviceScaleFactor: 1,
      clip: { x: 0, y: 0, width: 1180, height: 1700, scale: 1 },
      captureBeyondViewport: true,
    });
    log('infinite-scroll card translated incrementally with the cached feed profile (no analyst call)');

    // ---------------------------------------------------------------------
    // 16b. Generic late-loaded content: Discourse appends topic-list rows as
    //      <tr>, and ordinary sites append new sections/paragraphs. Both
    //      used to miss the live observer, so rows stayed untranslated until
    //      a full retranslation. The incremental pass must reuse the profile.
    // ---------------------------------------------------------------------
    const listStart = mock.requests.length;
    const listPage = await cdp.createTarget(`${mock.url}/discourse-list.html`);
    const listSession = listPage.sessionId;
    await cdp.waitFor(listSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const listTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/discourse-list.html'))?.id)()`);
    assert.ok(listTabId, 'Discourse list fixture tab should be visible');
    let listState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${listTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        listState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(listState, 'Discourse list fixture should reach a terminal state');
    assert.equal(listState.status, 'done', JSON.stringify(listState.error || {}));
    assert.equal(listState.profile.contentMode, 'article');
    assert.equal(listState.discourseSite, true);
    assert.equal(await cdp.evaluate(listSession, `document.querySelectorAll('.topic-list-item .yy-translation').length`), 2,
      'both initial topic-list rows should be translated');
    const listMoreStart = mock.requests.length;
    await cdp.evaluate(listSession, `window.__addDiscourseListRows()`);
    await cdp.waitFor(listSession, `document.querySelectorAll('.topic-list-item .yy-translation').length === 4`, {
      label: 'late-loaded Discourse topic-list rows translated', timeout: 12_000, interval: 120,
    });
    const listAfter = await cdp.evaluate(listSession, `(() => ({
      rows: [...document.querySelectorAll('.topic-list-item')].map((row) => ({
        source: row.querySelector('.yy-source .title')?.textContent || '',
        translation: row.querySelector('.yy-translation')?.textContent || '',
        href: row.querySelector('.yy-translation a[data-yy-link="true"]')?.getAttribute('href') || '',
      })),
    }))()`);
    assert.match(listAfter.rows[2].translation, /新的史诗战场需要加入评级要求/);
    assert.match(listAfter.rows[3].translation, /为什么地下城查找器仍然忽视治疗者/);
    assert.match(listAfter.rows[2].href, /\/en\/wow\/t\/fixture-battleground\/1003$/);
    const listMoreKinds = mock.requests.slice(listMoreStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation').map((r) => r.kind);
    assert.equal(listMoreKinds.filter((k) => k === 'analysis').length, 0, 'new topic rows must reuse the cached article profile');
    assert.ok(listMoreKinds.includes('translation'), 'new topic rows should be sent for incremental translation');
    let listMoreState = null;
    for (let i = 0; i < 120; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${listTabId} })).state)()`);
      if (res?.status === 'done' && res?.incremental === true) {
        listMoreState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(listMoreState, 'Discourse list incremental state should complete');
    assert.equal(listMoreState.incrementalCount, 2);
    assert.match(listMoreState.notice, /页面动态加载的 2 段内容已自动补译/);

    const lazyStart = mock.requests.length;
    const lazyPage = await cdp.createTarget(`${mock.url}/lazy-list.html`);
    const lazySession = lazyPage.sessionId;
    await cdp.waitFor(lazySession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const lazyTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/lazy-list.html'))?.id)()`);
    assert.ok(lazyTabId, 'generic lazy-list fixture tab should be visible');
    await cdp.waitFor(lazySession, `document.querySelectorAll('#content > h1 + p .yy-translation').length === 1`, {
      label: 'generic lazy-list initial paragraph translated', timeout: 12_000,
    });
    let lazyState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${lazyTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        lazyState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(lazyState && lazyState.status === 'done', 'generic lazy-list fixture should finish its initial translation');
    assert.equal(lazyState.profile.contentMode, 'article');
    assert.equal(lazyState.discourseSite, false);
    assert.equal(await cdp.evaluate(lazySession, `document.querySelectorAll('.story-card').length`), 0);
    const lazyMoreStart = mock.requests.length;
    await cdp.evaluate(lazySession, `window.__addLazyStory()`);
    await cdp.waitFor(lazySession, `document.querySelectorAll('.story-card .yy-translation').length === 2`, {
      label: 'late-loaded generic article card translated', timeout: 12_000, interval: 120,
    });
    const lazyAfter = await cdp.evaluate(lazySession, `(() => ({
      heading: document.querySelector('.story-card h2 .yy-translation')?.textContent || '',
      paragraph: document.querySelector('.story-card p .yy-translation')?.textContent || '',
    }))()`);
    assert.match(lazyAfter.heading, /为什么新的 PvP 赛季需要更清晰的奖励说明/);
    assert.match(lazyAfter.paragraph, /玩家需要一条可预期的路径/);
    const lazyMoreKinds = mock.requests.slice(lazyMoreStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation').map((r) => r.kind);
    assert.equal(lazyMoreKinds.filter((k) => k === 'analysis').length, 0, 'a generic site should reuse its cached profile');
    assert.ok(lazyMoreKinds.includes('translation'), 'late-loaded generic card should be translated incrementally');
    let lazyMoreState = null;
    for (let i = 0; i < 120; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${lazyTabId} })).state)()`);
      if (res?.status === 'done' && res?.incremental === true) {
        lazyMoreState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(lazyMoreState, 'generic lazy-list incremental state should complete');
    assert.equal(lazyMoreState.incrementalCount, 2);
    assert.match(lazyMoreState.notice, /页面动态加载的 2 段内容已自动补译/);
    log('late-loaded Discourse topic rows and generic lazy-loaded article cards translate incrementally');

    // ---------------------------------------------------------------------
    // 16c. GitHub-style mixed-language page. The page-level primary language
    //      is English (so it still needs an analyst), but three descriptions
    //      are already in the target language. The h1/h3 name headings contain
    //      the username and repository identifiers. Neither may be translated.
    // ---------------------------------------------------------------------
    const ghStart = mock.requests.length;
    const ghPage = await cdp.createTarget(`${mock.url}/github-repos.html`);
    const ghSession = ghPage.sessionId;
    await cdp.waitFor(ghSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const ghTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/github-repos.html'))?.id)()`);
    assert.ok(ghTabId, 'GitHub-like fixture tab should be visible');
    let ghState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${ghTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        ghState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(ghState, 'GitHub-like fixture should reach a terminal state');
    assert.equal(ghState.status, 'done', JSON.stringify(ghState.error || {}));
    assert.equal(ghState.languageDecision.local, true);
    assert.equal(ghState.languageDecision.primaryIsTarget, false, 'the English-page hint must not disable per-block filtering');
    assert.equal(ghState.languageDecision.decision, 'filtered_target_language_blocks');
    assert.equal(ghState.languageDecision.skippedBlocks, 3, 'only the three already-Chinese descriptions should be skipped');
    assert.equal(ghState.languageDecision.selectedBlocks, ghState.languageDecision.totalBlocks - 3);
    await cdp.waitFor(ghSession, `!!document.querySelector('#repo-description-en .yy-translation')`, {
      label: 'English repository description translated on mixed GitHub page', timeout: 12_000,
    });
    const ghInfo = await cdp.evaluate(ghSession, `(() => {
      const q = (selector) => document.querySelector(selector);
      const wrapped = (selector) => !!q(selector)?.querySelector('.yy-wrap, .yy-translation');
      return {
        profileWrap: wrapped('#profile-names'),
        profileText: q('#profile-names')?.innerText.replace(/\\s+/g, ' ').trim() || '',
        bioWrap: wrapped('#profile-bio'),
        zhDescriptionWrap: wrapped('#repo-description-zh'),
        mixedDescriptionWrap: wrapped('#repo-description-mixed'),
        repoHeadingWraps: [...document.querySelectorAll('.repo-list h3')].filter((h3) => h3.querySelector('.yy-wrap, .yy-translation')).length,
        metadataWraps: [...document.querySelectorAll('.repo-list .repo-meta')].filter((meta) => meta.querySelector('.yy-wrap, .yy-translation')).length,
        metadataText: [...document.querySelectorAll('.repo-list .repo-meta')].map((meta) => meta.innerText.replace(/\\s+/g, ' ').trim()),
        englishDescription: q('#repo-description-en .yy-translation')?.textContent || '',
        leaksMarkers: /[⟦⟧]/.test(q('main').innerText),
      };
    })()`);
    assert.equal(ghInfo.profileWrap, false, 'profile display name and username must not be wrapped for translation');
    assert.equal(ghInfo.profileText, 'sampleuser sampleuser');
    assert.equal(ghInfo.bioWrap, false, 'target-language profile bio must not be translated');
    assert.equal(ghInfo.zhDescriptionWrap, false, 'target-language repository description must not be translated');
    assert.equal(ghInfo.mixedDescriptionWrap, false, 'Chinese description with product names must not be translated');
    assert.equal(ghInfo.repoHeadingWraps, 0, 'repository-name headings must not be translated');
    assert.equal(ghInfo.metadataWraps, 0, 'repository language/license/updated metadata rows must not be translated');
    assert.deepEqual(ghInfo.metadataText, [
      'JavaScript MIT License Updated Dec 22, 2026',
      'JavaScript MIT License Updated Dec 20, 2026',
      'TypeScript MIT License Updated Aug 17, 2026',
    ]);
    assert.match(ghInfo.englishDescription, /一个轻量级助手/);
    assert.equal(ghInfo.leaksMarkers, false);
    const ghRequests = mock.requests.slice(ghStart);
    assert.equal(ghRequests.filter((r) => r.kind === 'analysis').length, 1, 'the mixed page still uses the analyst for its English content');
    const ghSentText = ghRequests.filter((r) => r.kind === 'translation').flatMap((r) => r.blocks.map((b) => b.text)).join('\n');
    assert.match(ghSentText, /A lightweight helper that keeps your browser session alive/);
    assert.doesNotMatch(ghSentText, /一个用于整理和复用翻译术语表的中文仓库|AI 资产治理平台|这是用于测试的中文仓库描述/);
    assert.doesNotMatch(ghSentText, /sampleuser|translation-helper|session-helper|mixed-notes/);
    assert.doesNotMatch(ghSentText, /MIT License|Updated Dec|programmingLanguage/i);
    log('GitHub-style mixed page skips target-language descriptions, usernames, repository-name headings and metadata rows');

    // ---------------------------------------------------------------------
     // 17. Reddit-like feed cards with -webkit-line-clamp previews: content
    //     must not squeeze together and translation-only must hide the source.
    // ---------------------------------------------------------------------
    const redditStart = mock.requests.length;
    const redditPage = await cdp.createTarget(`${mock.url}/reddit-preview.html`);
    const redditSession = redditPage.sessionId;
    await cdp.waitFor(redditSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    const redditTabId = await cdp.evaluate(popupSession, `(async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('/reddit-preview.html'))?.id)()`);
    assert.ok(redditTabId, 'Reddit preview fixture tab should be visible');
    let redditState = null;
    for (let i = 0; i < 180; i += 1) {
      const res = await cdp.evaluate(popupSession, `(async () => (await chrome.runtime.sendMessage({ type: 'YY_GET_POPUP_STATE', tabId: ${redditTabId} })).state)()`);
      if (res && (res.status === 'done' || res.status === 'error' || res.status === 'skipped')) {
        redditState = res;
        break;
      }
      await sleep(100);
    }
    assert.ok(redditState, 'Reddit preview fixture should reach a terminal state');
    assert.equal(redditState.status, 'done', JSON.stringify(redditState.error || {}));
    assert.equal(redditState.profile.contentMode, 'feed');
    await cdp.waitFor(redditSession, `document.querySelectorAll('.yy-translation').length === 6`, {
      label: 'Reddit preview fixture translated', timeout: 10_000,
    });
    const redditInfo = await cdp.evaluate(redditSession, `(() => {
      const cards = [...document.querySelectorAll('shreddit-post')];
      const firstBody = cards[0].querySelector('[slot="text-body"]');
      const firstP = firstBody.querySelector('p');
      const secondP = cards[1].querySelector('p');
      const source = firstP.querySelector('.yy-source');
      const wrap = firstP.querySelector('.yy-wrap');
      const csBody = getComputedStyle(firstBody);
      const csP2 = getComputedStyle(secondP);
      return {
        total: document.querySelectorAll('.yy-translation').length,
        wrapCount: document.querySelectorAll('.yy-wrap').length,
        bodyDisplay: csBody.display,
        bodyClamp: csBody.getPropertyValue('-webkit-line-clamp'),
        secondPDisplay: csP2.display,
        secondPClamp: csP2.getPropertyValue('-webkit-line-clamp'),
        wrapDisplay: wrap ? getComputedStyle(wrap).display : '',
        sourceDisplay: source ? getComputedStyle(source).display : '',
        sourceText: source?.textContent || '',
        bodyText: firstP.innerText,
      };
    })()`);
    assert.equal(redditInfo.total, 6);
    assert.equal(redditInfo.wrapCount, 6);
    assert.equal(redditInfo.bodyDisplay, 'block', 'clamped preview wrapper should be unclamped');
    assert.equal(redditInfo.bodyClamp, 'none');
    assert.equal(redditInfo.secondPDisplay, 'block', 'line-clamped body host should be unclamped');
    assert.equal(redditInfo.secondPClamp, 'none');
    assert.equal(redditInfo.wrapDisplay, 'block');
    assert.notEqual(redditInfo.sourceDisplay, 'none');
    assert.match(redditInfo.sourceText, /No errors\. No warnings\. Just vibes\./);
    assert.match(redditInfo.bodyText, /零报错/);
    await cdp.screenshot(redditSession, path.join(DOCS, 'reddit-preview.png'), {
      width: 1180, height: 900, deviceScaleFactor: 1,
      clip: { x: 0, y: 0, width: 1180, height: 1000, scale: 1 },
      captureBeyondViewport: true,
    });

    await cdp.evaluate(popupSession, `document.getElementById('modeTranslation').click()`);
    await cdp.waitFor(redditSession, `document.documentElement.dataset.yyDisplay === 'translation' && getComputedStyle(document.querySelector('shreddit-post p .yy-source')).display === 'none'`, {
      label: 'translation-only preview source hidden', timeout: 10_000,
    });
    const redditOnly = await cdp.evaluate(redditSession, `(() => {
      const cards = [...document.querySelectorAll('shreddit-post')];
      const firstP = cards[0].querySelector('p');
      const source = firstP.querySelector('.yy-source');
      const parent = cards[0].querySelector('[slot="text-body"]');
      return {
        sourceDisplay: getComputedStyle(source).display,
        sourceText: source.textContent,
        visibleText: firstP.innerText,
        parentClamp: getComputedStyle(parent).getPropertyValue('-webkit-line-clamp'),
        sourceCount: document.querySelectorAll('shreddit-post .yy-source').length,
      };
    })()`);
    assert.equal(redditOnly.sourceDisplay, 'none');
    assert.match(redditOnly.sourceText, /No errors\. No warnings\. Just vibes\./);
    assert.doesNotMatch(redditOnly.visibleText, /No errors\. No warnings\. Just vibes\./, 'translation-only mode must not show the original preview text');
    assert.match(redditOnly.visibleText, /零报错/);
    assert.equal(redditOnly.parentClamp, 'none');
    await cdp.evaluate(popupSession, `document.getElementById('modeBilingual').click()`);
    await cdp.waitFor(redditSession, `document.documentElement.dataset.yyDisplay === 'bilingual' && getComputedStyle(document.querySelector('shreddit-post p .yy-source')).display !== 'none'`, {
      label: 'reddit preview restored to bilingual', timeout: 10_000,
    });
    const redditKinds = mock.requests.slice(redditStart).filter((r) => r.kind === 'analysis' || r.kind === 'translation').map((r) => r.kind);
    assert.equal(redditKinds.filter((k) => k === 'analysis').length, 1);
    await cdp.evaluate(popupSession, `chrome.runtime.sendMessage({ type: 'YY_RESTORE', tabId: ${redditTabId} })`);
    await cdp.waitFor(redditSession, `document.querySelectorAll('.yy-wrap').length === 0 && getComputedStyle(document.querySelector('shreddit-post [slot="text-body"]')).getPropertyValue('-webkit-line-clamp') === '2'`, {
      label: 'reddit preview originals and clamp styles restored', timeout: 10_000,
    });
    const redditRestored = await cdp.evaluate(redditSession, `(() => {
      const cards = [...document.querySelectorAll('shreddit-post')];
      return {
        wrappers: document.querySelectorAll('.yy-wrap, .yy-source, .yy-translation').length,
        bodyClamp: getComputedStyle(cards[0].querySelector('[slot="text-body"]')).getPropertyValue('-webkit-line-clamp'),
        secondPClamp: getComputedStyle(cards[1].querySelector('p')).getPropertyValue('-webkit-line-clamp'),
      };
    })()`);
    assert.equal(redditRestored.wrappers, 0);
    assert.equal(redditRestored.bodyClamp, '2');
    assert.equal(redditRestored.secondPClamp, '2');
    log('Reddit-like clamped previews render cleanly and translation-only hides the source');

    // ---------------------------------------------------------------------
    // 15. Long analysis (> Chrome's 30s worker idle window) with the popup
    //     closed: page heartbeat + worker keepalive must keep the job alive.
    // ---------------------------------------------------------------------
    const slowStart = mock.requests.length;
    mock.setMode({ analysisDelayMs: 35_000 });
    // Remove the popup's 700ms polling from the equation, as in real usage
    // after the user closes the action popup.
    await cdp.navigate(popupSession, 'about:blank');
    const slowPage = await cdp.createTarget(`${mock.url}/biomed.html?slowheartbeat=1`);
    const slowSession = slowPage.sessionId;
    await cdp.waitFor(slowSession, `document.readyState === 'complete' && !!document.getElementById('yiyu-overlay-root')`);
    await cdp.waitFor(slowSession, `document.querySelectorAll('.yy-translation').length > 10`, {
      label: 'slow analysis surviving worker idle window', timeout: 70_000, interval: 250,
    });
    assert.match(await cdp.evaluate(slowSession, `document.querySelector('h1 .yy-translation')?.textContent || ''`), /肠道微生物组/);
    const slowKinds = mock.requests.slice(slowStart).map((r) => r.kind);
    assert.ok(slowKinds.includes('analysis'));
    assert.ok(slowKinds.includes('translation'));
    log('35s analysis with popup closed finished; worker heartbeat/keepalive works');

    // ---------------------------------------------------------------------
    // Final summary
    // ---------------------------------------------------------------------
    log('all E2E checks passed');
    console.log(JSON.stringify({
      ok: true,
      translationBlocks: domDone.count,
      modelCalls: mock.requests.length,
      screenshots: [
        'docs/popup-onboarding.png', 'docs/popup-settings.png', 'docs/popup-concurrency.png', 'docs/popup-translated.png',
        'docs/article-bilingual.png', 'docs/comment-backtranslate.png',
        'docs/feed-colloquial.png', 'docs/feed-incremental.png', 'docs/reddit-preview.png', 'docs/popup-feed.png',
      ],
    }, null, 2));
  } catch (error) {
    console.error('[e2e] FAILED:', error?.stack || error);
    try {
      if (popupSession) {
        const shot = path.join(TMP, 'e2e-failure-popup.png');
        await cdp.screenshot(popupSession, shot);
        console.error('[e2e] failure popup screenshot:', shot);
      }
      if (fixture?.sessionId) {
        const shot = path.join(TMP, 'e2e-failure-page.png');
        await cdp.screenshot(fixture.sessionId, shot);
        console.error('[e2e] failure page screenshot:', shot);
      }
    } catch { /* ignore */ }
    process.exitCode = 1;
  } finally {
    try { if (cdp) await cdp.close(); } catch { /* ignore */ }
    await sleep(250);
    if (chrome?.child) killTree(chrome.child.pid);
    try { await mock.close(); } catch { /* ignore */ }
  }
}

main();
