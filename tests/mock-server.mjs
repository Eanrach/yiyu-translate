import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  BIOMED_PROFILE, DOCS_PROFILE, CHINESE_PROFILE, FEED_PROFILE, FEED_ZH, COMMENTS,
  mockTranslation, normalizeMockKey,
} from './mock-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.resolve(__dirname, '..', 'fixtures');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

const MOCK_LINK_RE = /⟦L(\d+)⟧([\s\S]*?)⟦\/L\1⟧/g;

function stripMockLinkMarkers(text) {
  return String(text || '').replace(MOCK_LINK_RE, '$2');
}

function restoreMockLinkMarkers(source, translated, { technical, feedBatch }) {
  const matches = [...String(source || '').matchAll(new RegExp(MOCK_LINK_RE.source, 'g'))];
  if (!matches.length) return translated;
  const labelToTranslation = (label) => (
    (feedBatch && FEED_ZH.get(normalizeMockKey(label)))
    || mockTranslation(label, { technical })
  );
  const placements = [];
  let cursor = 0;
  let ok = true;
  for (const match of matches) {
    const labelTranslation = labelToTranslation(match[2]);
    const index = String(translated).indexOf(labelTranslation, cursor);
    if (index < 0) {
      ok = false;
      break;
    }
    placements.push({ id: match[1], labelTranslation, index });
    cursor = index + labelTranslation.length;
  }
  if (!ok) {
    return matches.length === 1
      ? `⟦L${matches[0][1]}⟧${translated}⟦/L${matches[0][1]}⟧`
      : translated;
  }
  let out = '';
  let last = 0;
  for (const placement of placements) {
    out += translated.slice(last, placement.index);
    out += `⟦L${placement.id}⟧${placement.labelTranslation}⟦/L${placement.id}⟧`;
    last = placement.index + placement.labelTranslation.length;
  }
  out += translated.slice(last);
  return out;
}

const INDEX = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>译域 · 本地测试页</title>
<style>body{max-width:680px;margin:60px auto;padding:0 24px;font:16px/1.8 "Microsoft YaHei",sans-serif;color:#1e302a;background:#f6f2e9}h1{font-size:28px}a{color:#0f7965}</style>
<h1>译域 · 本地测试页</h1><p>下面页面由本地 mock server 提供，不会访问外网。模型回复来自测试夹具，不是真实模型的翻译结果。</p>
<ul><li><a href="/biomed.html">生物医学文章（含评论区，用于测试回译）</a></li>
<li><a href="/docs.html">Chrome 扩展技术教程（含代码块）</a></li>
<li><a href="/chinese.html">中文页面（用于测试同语言跳过）</a></li></ul>`;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 4 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.end(JSON.stringify(payload));
}

function chatResponse(content, model = 'mock-translator') {
  return {
    id: `chatcmpl-mock-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 },
  };
}

function pickProfile(evidence) {
  if (evidence?.feed?.isFeed === true) return FEED_PROFILE;
  const corpus = [
    evidence?.url, evidence?.host, evidence?.titles?.h1, evidence?.titles?.documentTitle,
    evidence?.site?.name, evidence?.meta?.journalTitle, evidence?.excerpt,
  ].map((v) => String(v || '')).join(' ');
  if (/zh-cn|zh-hans/i.test(evidence?.language?.htmlLang || '') && /浏览器扩展开发指南/.test(corpus)) {
    return CHINESE_PROFILE;
  }
  if (/gut microbiome|helix review/i.test(corpus)) return BIOMED_PROFILE;
  if (/service worker|atlas engineering notes/i.test(corpus)) return DOCS_PROFILE;
  return {
    ...BIOMED_PROFILE,
    origin: {
      siteName: evidence?.site?.name || evidence?.host || '未能确定',
      publisher: evidence?.site?.publisher || evidence?.site?.name || '未能确定',
      sourceType: '未能确定',
      evidence: '本地 mock server 的通用回退画像。',
    },
    pageType: '网页',
    domain: { label: '通用', path: '通用 > 综合内容' },
    topic: evidence?.titles?.h1 || evidence?.titles?.documentTitle || '测试页面',
    articleTitle: evidence?.titles?.h1 || evidence?.titles?.documentTitle || '测试页面',
    sourceLanguage: {
      code: evidence?.language?.code || 'en',
      name: 'English',
      nameZh: '英语',
    },
    terminology: [],
    translationStrategy: '依据页面语境准确翻译，保留数字、专名与代码标识符，术语前后一致。',
  };
}

function extractTaggedJson(content, tag) {
  const startTag = `<${tag}>`;
  const endTag = `</${tag}>`;
  const start = content.indexOf(startTag);
  const end = content.indexOf(endTag, start + startTag.length);
  if (start < 0 || end < 0) return null;
  try {
    return JSON.parse(content.slice(start + startTag.length, end).trim());
  } catch {
    return null;
  }
}

function extractBlocks(content) {
  const marker = '"blocks"';
  const markerPos = content.indexOf(marker);
  if (markerPos < 0) return null;
  const start = content.indexOf('[', markerPos);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < content.length; i += 1) {
    const ch = content[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(content.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractDraft(content) {
  const match = /\{"draft":\s*("(?:\\.|[^"\\])*")\}/.exec(content);
  if (!match) return null;
  try {
    return JSON.parse(`{"draft":${match[1]}}`).draft;
  } catch {
    return null;
  }
}

function isTechnicalBlocks(blocks) {
  return blocks.some((b) => {
    const key = normalizeMockKey(b.text);
    return /service worker|Manifest V3|sendResponse|chrome\.runtime|冷启动/.test(key);
  });
}

/**
 * Starts a local fixture + OpenAI-compatible mock server.
 * Every LLM call is recorded so browser tests can assert order and payloads.
 */
export async function startMockServer({ port = 0, latencyMs = 120 } = {}) {
  const requests = [];
  const modes = {
    analysisInvalid: false, failTranslations: false, unauthorized: false,
    analysisDelayMs: 0, translationDelayMs: 0,
    dropLinkMarkersOnce: false,
  };
  let activeTranslationRequests = 0;
  let maxActiveTranslationRequests = 0;
  let server;

  async function handleChat(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = messages.map((m) => (m.role === 'system' ? String(m.content || '') : '')).join('\n');
    const user = messages.filter((m) => m.role === 'user').map((m) => String(m.content || '')).join('\n');
    const model = String(body.model || '');
    const isAnalyst = system.includes('资深本地化与研究专家') || system.includes('资深本地化与术语研判专家')
      || system.includes('资深本地化研判专家');
    const isComment = system.includes('社区评论回译专家');
    const isTest = system.includes('connectivity probe');
    const kind = isAnalyst ? 'analysis' : isComment ? 'comment' : isTest ? 'test' : (system.includes('专业翻译引擎') ? 'translation' : 'unknown');
    const record = {
      kind,
      at: Date.now(),
      model,
      system,
      messages,
    };
    if (isTest) {
      requests.push(record);
      return { status: 200, payload: chatResponse('OK', model) };
    }
    if (modes.unauthorized || model === 'mock-unauthorized') {
      record.rejected = 'unauthorized';
      requests.push(record);
      return { status: 401, payload: { error: { message: 'Mock: invalid API key.', type: 'authentication_error' } } };
    }
    if (isAnalyst) {
      if (modes.analysisDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, modes.analysisDelayMs));
      }
      if (modes.analysisInvalid) {
        record.invalid = true;
        requests.push(record);
        return { status: 200, payload: chatResponse('I am unable to produce JSON right now.', model) };
      }
      const evidence = extractTaggedJson(user, 'page_evidence');
      const profile = pickProfile(evidence);
      record.profileDomain = profile.domain.label;
      requests.push(record);
      return { status: 200, payload: chatResponse(JSON.stringify(profile), model) };
    }
    if (isComment) {
      const draft = extractDraft(user);
      record.draft = draft;
      let translation;
      let alreadyTarget = false;
      if (!draft) {
        translation = '';
      } else if (COMMENTS.has(draft.trim())) {
        translation = COMMENTS.get(draft.trim());
      } else if (!/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(draft)) {
        translation = draft;
        alreadyTarget = true;
      } else {
        translation = `Mock English back-translation: ${draft}`;
      }
      const payload = {
        detectedLanguage: alreadyTarget ? 'English' : '简体中文',
        alreadyTarget,
        translation,
      };
      requests.push(record);
      return { status: 200, payload: chatResponse(JSON.stringify(payload), model) };
    }
    if (kind === 'translation') {
      const blocks = extractBlocks(user) || [];
      record.blocks = blocks;
      activeTranslationRequests += 1;
      maxActiveTranslationRequests = Math.max(maxActiveTranslationRequests, activeTranslationRequests);
      try {
        if (modes.translationDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, modes.translationDelayMs));
        }
        if (modes.failTranslations) {
          record.rejected = 'translation_failure';
          requests.push(record);
          return { status: 500, payload: { error: { message: 'Mock: translation backend temporarily unavailable.' } } };
        }
        const technical = isTechnicalBlocks(blocks) || system.includes('浏览器扩展开发');
        const feedBatch = blocks.some((b) => FEED_ZH.has(normalizeMockKey(stripMockLinkMarkers(b.text))));
        const payload = {
          translations: blocks.map((block) => {
            const plainText = stripMockLinkMarkers(block.text);
            const translated = feedBatch
              ? (FEED_ZH.get(normalizeMockKey(plainText)) || `【模拟译文】${plainText}`)
              : mockTranslation(plainText, { technical });
            let text = restoreMockLinkMarkers(block.text, translated, { technical, feedBatch });
            if (modes.dropLinkMarkersOnce && /⟦\s*L\s*\d+\s*⟧/.test(block.text)) {
              text = stripMockLinkMarkers(text);
              modes.dropLinkMarkersOnce = false;
            }
            return { id: block.id, text };
          }),
        };
        requests.push(record);
        return { status: 200, payload: chatResponse(JSON.stringify(payload), model) };
      } finally {
        activeTranslationRequests -= 1;
      }
    }
    requests.push(record);
    return { status: 400, payload: { error: { message: 'Mock server could not identify the task in this prompt.' } } };
  }

  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
        res.end();
        return;
      }
      if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { error: { message: 'Invalid JSON body' } });
          return;
        }
        if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
        const { status, payload } = await handleChat(body);
        sendJson(res, status, payload);
        return;
      }
      if (url.pathname === '/__requests' && req.method === 'GET') {
        sendJson(res, 200, requests.map((r) => ({
          kind: r.kind, at: r.at, model: r.model, profileDomain: r.profileDomain,
          blockCount: r.blocks?.length, draft: r.draft, rejected: r.rejected, invalid: r.invalid,
          systemContainsDomain: /Helix Review|Atlas Engineering Notes|免疫学|浏览器扩展开发|信息流|ProgrammerHumor/.test(r.system || ''),
        })));
        return;
      }
      if (url.pathname === '/__requests-full' && req.method === 'GET') {
        sendJson(res, 200, requests);
        return;
      }
      if (url.pathname === '/__reset' && req.method === 'POST') {
        requests.length = 0;
        modes.analysisInvalid = false;
        modes.failTranslations = false;
        modes.unauthorized = false;
        modes.analysisDelayMs = 0;
        modes.translationDelayMs = 0;
        sendJson(res, 200, { ok: true });
        return;
      }
      if (url.pathname === '/__mode' && req.method === 'POST') {
        const raw = await readBody(req);
        const body = JSON.parse(raw || '{}');
        if (typeof body.analysisInvalid === 'boolean') modes.analysisInvalid = body.analysisInvalid;
        if (typeof body.failTranslations === 'boolean') modes.failTranslations = body.failTranslations;
        if (typeof body.unauthorized === 'boolean') modes.unauthorized = body.unauthorized;
        if (typeof body.analysisDelayMs === 'number') modes.analysisDelayMs = Math.max(0, body.analysisDelayMs);
        if (typeof body.translationDelayMs === 'number') modes.translationDelayMs = Math.max(0, body.translationDelayMs);
        sendJson(res, 200, { ok: true, modes });
        return;
      }
      if (url.pathname === '/health') {
        sendJson(res, 200, { ok: true, requests: requests.length });
        return;
      }
      if (req.method === 'GET') {
        if (url.pathname === '/') {
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME['.html']);
          res.end(INDEX);
          return;
        }
        const discourseTopic = /^\/en\/wow\/t\/fixture-topic\/2423567(?:\/\d+)?\/?$/.test(url.pathname);
        const name = discourseTopic ? 'discourse.html' : path.basename(url.pathname);
        const file = path.join(FIXTURES, name);
        if (file.startsWith(FIXTURES) && fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');
          fs.createReadStream(file).pipe(res);
          return;
        }
      }
      sendJson(res, 404, { error: { message: 'Not found' } });
    } catch (error) {
      sendJson(res, 500, { error: { message: String(error?.message || error) } });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;
  return {
    server,
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    requests,
    modes,
    get maxActiveTranslations() {
      return maxActiveTranslationRequests;
    },
    resetMaxConcurrency() {
      maxActiveTranslationRequests = 0;
    },
    reset() {
      requests.length = 0;
      modes.analysisInvalid = false;
      modes.failTranslations = false;
      modes.unauthorized = false;
      modes.analysisDelayMs = 0;
      modes.translationDelayMs = 0;
      modes.dropLinkMarkersOnce = false;
    },
    setMode(patch) {
      Object.assign(modes, patch);
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.MOCK_PORT || 8765);
  const mock = await startMockServer({ port, latencyMs: 180 });
  console.log(`译域 mock server: ${mock.url}`);
  console.log(`  fixtures: ${mock.url}/biomed.html  ${mock.url}/docs.html  ${mock.url}/chinese.html`);
  console.log('  OpenAI-compatible endpoint: POST /v1/chat/completions');
}
