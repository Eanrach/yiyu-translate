import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  TARGET_LANGUAGES, resolveTarget, languageKey, guessLanguage, isSameLanguage, targetPromptName,
} from '../lib/languages.js';
import { DEFAULT_CONFIG, sanitizeConfig, hasApiConfig, publicConfig } from '../lib/config.js';
import { normalizeEndpoint, chatCompletion, LLMError } from '../lib/endpoint.js';
import {
  extractJsonValue, normalizeProfile, parseAnalysisResponse, parseTranslationsResponse,
  parseCommentResponse, buildHeuristicProfile, ResponseParseError,
} from '../lib/parsing.js';
import {
  buildAnalystMessages, buildTranslationMessages, buildCommentMessages, compactAnalystEvidence,
} from '../lib/prompts.js';
import { chunkBlocks } from '../lib/batching.js';
import {
  choosePrimaryLanguage, blockNeedsTranslation, normalizeDetectedLanguages, targetKeyFor,
} from '../lib/language-routing.js';

const targetZh = resolveTarget({ targetLanguage: 'zh-CN', customTarget: '' });

const evidence = {
  url: 'https://journal.example.org/articles/gut-immunity',
  host: 'journal.example.org',
  path: '/articles/gut-immunity',
  canonical: 'https://journal.example.org/articles/gut-immunity',
  titles: {
    documentTitle: 'How the Gut Microbiome Trains the Human Immune System | Helix Review',
    h1: 'How the Gut Microbiome Trains the Human Immune System',
    ogTitle: 'How the Gut Microbiome Trains the Human Immune System',
    structuredTitle: '',
  },
  site: { name: 'Helix Review', applicationName: '', publisher: 'Helix Review Press', author: 'Dr. Maya Collins' },
  meta: {
    description: 'A research review of how gut microbes educate immune cells and shape vaccine responses.',
    keywords: 'microbiome, immunology, immune system, gut bacteria, vaccine',
    ogType: 'article',
    articleSection: 'Immunology',
    jsonLdTypes: ['Article', 'NewsArticle'],
    journalTitle: 'Helix Review of Biomedical Science',
    lang: 'en',
  },
  headings: ['The gut as an immune organ', 'What the evidence shows', 'Open questions'],
  breadcrumb: 'Research / Immunology',
  excerpt: 'The trillions of microbes living in the human gut do more than digest food. They continually educate the immune system, teaching it to tolerate harmless organisms while remaining ready to fight pathogens. This review examines the evidence linking gut microbiome composition with immune development and vaccine responses.',
  language: { htmlLang: 'en', code: 'en', confidence: 'high' },
};

function sampleAnalysisJson() {
  return {
    origin: {
      siteName: 'Helix Review',
      publisher: 'Helix Review Press',
      sourceType: '学术期刊',
      evidence: '域名 journal.example.org、citation_journal_title 与 JSON-LD Article',
    },
    pageType: '研究综述',
    domain: { label: '免疫学', path: '医学与生命科学 > 免疫学 > 肠道黏膜免疫' },
    topic: '肠道微生物组如何训练人体免疫系统并影响疫苗应答',
    articleTitle: 'How the Gut Microbiome Trains the Human Immune System',
    sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
    register: '学术严谨',
    audience: '免疫学与生物医学研究人员',
    summary: '文章综述肠道微生物与免疫细胞发育、耐受及疫苗应答之间的关系。',
    terminology: [
      { source: 'gut microbiome', target: '肠道微生物组', note: '全文统一使用' },
      { source: 'immune tolerance', target: '免疫耐受', note: '' },
    ],
    translationStrategy: '采用免疫学规范术语，保持学术语体的严谨和限定；菌群名称不臆造译名，首次出现可保留拉丁学名。',
  };
}

// ------------------------------- languages ---------------------------------

test('target language helpers cover built-in, custom and script-aware comparison', () => {
  assert.ok(TARGET_LANGUAGES.length >= 12);
  assert.equal(resolveTarget({ targetLanguage: 'ja' }).name, '日本語');
  assert.deepEqual(resolveTarget({ targetLanguage: '__custom__', customTarget: '文言文' }), {
    code: 'custom', name: '文言文', english: '文言文', isCustom: true,
  });
  assert.equal(targetPromptName(resolveTarget({ targetLanguage: 'zh-CN' })), '简体中文（Simplified Chinese）');
  assert.equal(languageKey('zh-TW'), 'zh-hant');
  assert.equal(languageKey('zh-CN'), 'zh-hans');
  assert.equal(languageKey('en-US'), 'en');
  assert.equal(isSameLanguage(resolveTarget({ targetLanguage: 'zh-CN' }), 'zh-Hans'), true);
  assert.equal(isSameLanguage(resolveTarget({ targetLanguage: 'zh-TW' }), 'zh-CN'), false);
  assert.equal(isSameLanguage(resolveTarget({ targetLanguage: 'en' }), 'en-GB'), true);
  assert.equal(isSameLanguage(resolveTarget({ targetLanguage: '__custom__', customTarget: '文言文' }), 'zh'), false);
});

test('lightweight language hint uses script and html lang', () => {
  assert.equal(guessLanguage({ langAttr: 'en-US', text: 'The immune system and the gut microbiome are deeply connected.' }).code, 'en');
  assert.equal(guessLanguage({ langAttr: 'ja', text: '腸内細菌は免疫系に重要な影響を与えます。' }).code, 'ja');
  assert.equal(guessLanguage({ langAttr: 'zh-CN', text: '肠道微生物组与人体免疫系统密切相关。' }).code, 'zh');
  assert.equal(guessLanguage({ langAttr: 'ko', text: '장내 미생물은 면역 체계에 중요한 영향을 미칩니다.' }).code, 'ko');
  assert.equal(guessLanguage({ langAttr: '', text: 'Die Darmflora und das Immunsystem sind eng miteinander verbunden.' }).code, 'de');
});

// --------------------------------- config ----------------------------------

test('config sanitises, strips defaults and never exposes API key in public config', () => {
  const cfg = sanitizeConfig({ endpoint: ' https://x.test/v1 ', model: ' m1 ', apiKey: ' secret ', outputEnabled: 'no', displayMode: 'weird' });
  assert.equal(cfg.endpoint, 'https://x.test/v1');
  assert.equal(cfg.model, 'm1');
  assert.equal(cfg.outputEnabled, true);
  assert.equal(cfg.displayMode, 'bilingual');
  assert.equal(hasApiConfig(cfg), true);
  const pub = publicConfig(cfg);
  assert.equal('apiKey' in pub, false);
  assert.equal('endpoint' in pub, false);
  assert.equal(pub.configured, true);
  assert.equal(pub.endpointHost, 'x.test');
  assert.equal(cfg.autoTranslate, false);
  assert.equal(DEFAULT_CONFIG.inputEnabled, true);
  assert.equal(DEFAULT_CONFIG.translationConcurrency, 4);
  assert.equal(cfg.translationConcurrency, 4);
  assert.equal(sanitizeConfig({ translationConcurrency: 99 }).translationConcurrency, 8);
  assert.equal(sanitizeConfig({ translationConcurrency: 1 }).translationConcurrency, 1);
  assert.equal(sanitizeConfig({ translationConcurrency: 0 }).translationConcurrency, 1);
  assert.equal(sanitizeConfig({ translationConcurrency: 'nope' }).translationConcurrency, 4);
});

// -------------------------------- endpoint ---------------------------------

test('endpoint normalisation accepts base or full URL and rejects unsafe forms', () => {
  assert.equal(normalizeEndpoint('https://api.example.com/v1/'), 'https://api.example.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1/chat/completions');
  assert.equal(normalizeEndpoint('http://localhost:11434/v1'), 'http://localhost:11434/v1/chat/completions');
  assert.throws(() => normalizeEndpoint('file:///etc/passwd'), /仅支持/);
  assert.throws(() => normalizeEndpoint('https://user:pass@example.com/v1'), /用户名或密码/);
  assert.throws(() => normalizeEndpoint('not a url'), /有效网址/);
});

test('Chat Completions client sends OpenAI-compatible JSON and maps errors', async () => {
  const requests = [];
  let mode = 'ok';
  let attempts = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      attempts += 1;
      requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || '{}') });
      res.setHeader('Content-Type', 'application/json');
      if (mode === 'unauthorized') {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { message: 'Invalid API key provided.' } }));
        return;
      }
      if (mode === 'retry' && attempts === 1) {
        res.statusCode = 429;
        res.end(JSON.stringify({ error: { message: 'Rate limit reached.' } }));
        return;
      }
      if (mode === 'array') {
        res.end(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: 'OK' }] } }] }));
        return;
      }
      res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Hello from the mock endpoint' } }],
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = {
    endpoint: `http://127.0.0.1:${port}/v1`,
    model: 'mock-model',
    apiKey: 'sk-test-not-real',
    messages: [{ role: 'user', content: 'Hi' }],
    maxRetries: 1,
    timeoutMs: 5000,
  };
  try {
    const clean = await chatCompletion(base);
    assert.equal(clean.content, 'Hello from the mock endpoint');
    assert.equal(requests[0].url, '/v1/chat/completions');
    assert.equal(requests[0].auth, 'Bearer sk-test-not-real');
    assert.deepEqual(requests[0].body, { model: 'mock-model', messages: base.messages, stream: false });

    mode = 'unauthorized';
    await assert.rejects(chatCompletion({ ...base, maxRetries: 2 }), (error) => {
      assert.ok(error instanceof LLMError);
      assert.equal(error.code, 'AUTH');
      assert.match(error.message, /401/);
      assert.equal(error.retryable, false);
      return true;
    });
    assert.equal(requests.filter((r) => r.auth === 'Bearer sk-test-not-real').length >= 2, true);

    mode = 'retry';
    attempts = 0;
    const retryResult = await chatCompletion({ ...base });
    assert.equal(retryResult.content, 'Hello from the mock endpoint');
    assert.equal(attempts, 2);

    mode = 'array';
    const arrayResult = await chatCompletion({ ...base });
    assert.equal(arrayResult.content, 'OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// -------------------------------- parsing ----------------------------------

test('extractJsonValue handles raw, fenced, prose-prefixed and nested JSON', () => {
  assert.deepEqual(extractJsonValue('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonValue('```json\n{"a": "b"}\n```'), { a: 'b' });
  assert.deepEqual(extractJsonValue('Here is my result:\n{"translations":[{"id":"b1","text":"你好 {世界}"}]}\nDone.'), {
    translations: [{ id: 'b1', text: '你好 {世界}' }],
  });
  assert.throws(() => extractJsonValue('sorry, no json here'), ResponseParseError);
});

test('analysis profile validates, normalises and carries target identity', () => {
  const profile = parseAnalysisResponse('```json\n' + JSON.stringify(sampleAnalysisJson()) + '\n```', { target: targetZh });
  assert.equal(profile.origin.siteName, 'Helix Review');
  assert.equal(profile.domain.label, '免疫学');
  assert.equal(profile.terminology.length, 2);
  assert.equal(profile.targetKey, 'zh-CN');
  assert.equal(profile.heuristic, false);
  assert.equal(profile.sourceLanguage.code, 'en');
  assert.throws(() => normalizeProfile({ origin: { siteName: 'x' }, domain: { label: 'x' } }, { target: targetZh }), /缺少文章标题/);
  assert.throws(() => normalizeProfile(null, { target: targetZh }), /JSON 对象/);
});

test('translation responses support object, array and id map forms', () => {
  const a = parseTranslationsResponse('{"translations":[{"id":"b1","text":" 你好 "},{"id":"b2","text":"世界"}]}');
  assert.equal(a.get('b1'), '你好');
  assert.equal(a.get('b2'), '世界');
  const b = parseTranslationsResponse('[{"id":"b1","text":"甲"},{"id":"b2","text":"乙"}]');
  assert.equal(b.get('b2'), '乙');
  const c = parseTranslationsResponse('{"translations":{"b1":"甲","b2":"乙"}}');
  assert.equal(c.get('b1'), '甲');
  assert.throws(() => parseTranslationsResponse('{"translations":[]}'), ResponseParseError);
});

test('comment response parser keeps alreadyTarget and accepts a plain single-field answer', () => {
  const a = parseCommentResponse('{"detectedLanguage":"简体中文","alreadyTarget":false,"translation":"The trial results were encouraging."}');
  assert.equal(a.alreadyTarget, false);
  assert.equal(a.translation, 'The trial results were encouraging.');
  const b = parseCommentResponse('{"detectedLanguage":"English","alreadyTarget":true,"translation":"Looks good!"}');
  assert.equal(b.alreadyTarget, true);
  const c = parseCommentResponse('Looks good to me!');
  assert.equal(c.translation, 'Looks good to me!');
});

test('feed profiles preserve terminology research fields and per-post contexts', () => {
  const raw = {
    contentMode: 'feed',
    origin: { siteName: 'Loop', publisher: 'Loop', sourceType: '社交信息流平台', evidence: '信息流卡片' },
    pageType: '信息流',
    domain: { label: '多社区信息流', path: '社交平台 > 综合社区信息流' },
    topic: '多个社区帖子的混合信息流',
    articleTitle: 'Loop 首页信息流',
    sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
    register: '网络社区口语',
    audience: '社区用户',
    summary: '测试用信息流画像。',
    terminology: [{
      source: 'MV3', type: 'abbreviation', preferredTarget: 'MV3', officialTarget: 'Manifest V3',
      communityTarget: 'MV3', keepOriginal: true, note: '社区缩写', evidence: 'Chrome 官方名称为 Manifest V3',
      confidence: 'high',
    }],
    translationStrategy: '口语化逐帖翻译。',
    feed: {
      platform: 'social_feed', overallTone: '轻松口语', defaultGuidance: '不写成书面说明文',
      groups: [{
        id: 'g1', community: 'r/ChromeExtensions', domainLabel: '浏览器扩展开发',
        domainPath: '软件工程 > Web 开发 > 浏览器扩展', tone: '技术求助', guidance: '保留 API 名称',
        terminology: [{
          source: 'chrome.runtime.onMessage', type: 'technical_term', target: 'chrome.runtime.onMessage',
          keepOriginal: true, confidence: 'high', evidence: 'API 标识符',
        }],
      }],
    },
  };
  const profile = parseAnalysisResponse(JSON.stringify(raw), { target: targetZh });
  assert.equal(profile.contentMode, 'feed');
  assert.equal(profile.feed.platform, 'social_feed');
  assert.equal(profile.feed.groups.length, 1);
  assert.equal(profile.feed.groups[0].id, 'g1');
  assert.equal(profile.feed.groups[0].terminology[0].keepOriginal, true);
  assert.equal(profile.terminology[0].source, 'MV3');
  assert.equal(profile.terminology[0].target, 'MV3');
  assert.equal(profile.terminology[0].officialTarget, 'Manifest V3');
  assert.equal(profile.terminology[0].communityTarget, 'MV3');
  assert.equal(profile.terminology[0].confidence, 'high');
  assert.equal(profile.terminology[0].type, 'abbreviation');
});

test('heuristic fallback keeps feed mode and local post contexts', () => {
  const feedEvidence = {
    ...evidence,
    feed: {
      isFeed: true,
      platform: 'social_feed',
      items: [{
        id: 'g1', community: 'r/ProgrammerHumor', title: 'When the code works on the first try',
        flair: '', postType: 'text', linkHost: '', excerpt: 'No errors. No warnings. Just vibes.',
      }],
    },
  };
  const profile = buildHeuristicProfile(feedEvidence, targetZh);
  assert.equal(profile.contentMode, 'feed');
  assert.equal(profile.register, '网络社区口语');
  assert.equal(profile.feed.groups[0].id, 'g1');
  assert.equal(profile.feed.groups[0].community, 'r/ProgrammerHumor');
  assert.match(profile.translationStrategy, /口语/);
});

test('heuristic fallback builds a usable profile when the analyst model misbehaves', () => {
  const profile = buildHeuristicProfile(evidence, targetZh);
  assert.equal(profile.heuristic, true);
  assert.equal(profile.articleTitle, evidence.titles.h1);
  assert.equal(profile.sourceLanguage.code, 'en');
  assert.match(profile.domain.label, /医学|生命|生物|免疫/);
  assert.match(profile.translationStrategy, /术语/);
  assert.equal(profile.targetKey, 'zh-CN');
  assert.equal(profile.origin.siteName, 'Helix Review');
});

// -------------------------------- prompts ----------------------------------

test('analyst prompt includes evidence, target language, anti-injection rule and strict JSON', () => {
  const messages = buildAnalystMessages(evidence, targetZh);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /不可信数据/);
  assert.match(messages[0].content, /只输出一个合法 JSON/);
  assert.match(messages[1].content, /简体中文/);
  assert.match(messages[1].content, /How the Gut Microbiome Trains/);
  assert.match(messages[1].content, /terminology\.target/);
});

test('analyst evidence is compacted while keeping every decision field', () => {
  const big = {
    ...evidence,
    excerpt: 'The trillions of microbes in the gut educate immune cells. '.repeat(200),
    headings: Array.from({ length: 24 }, (_, i) => `Heading number ${i}`),
    feed: { isFeed: false },
  };
  const compact = compactAnalystEvidence(big);
  assert.ok(compact.excerpt.length <= 2400);
  assert.equal(compact.headings.length, 10);
  assert.equal(compact.titles.h1, evidence.titles.h1);
  assert.equal(compact.site.name, 'Helix Review');
  assert.equal(compact.meta.journalTitle, 'Helix Review of Biomedical Science');
  assert.equal(compact.feed.isFeed, false);
  assert.equal(big.excerpt.length, 'The trillions of microbes in the gut educate immune cells. '.length * 200);
  const messages = buildAnalystMessages(big, targetZh);
  assert.ok(messages[1].content.length < JSON.stringify(big, null, 2).length);
  assert.match(messages[1].content, /How the Gut Microbiome Trains/);
  assert.match(messages[1].content, /"isFeed":false/);
});

test('translation prompt is built from the page profile and keeps blocks as untrusted data', () => {
  const profile = normalizeProfile(sampleAnalysisJson(), { target: targetZh });
  const blocks = [{ id: 'b1', text: 'The gut microbiome trains immune cells.' }];
  const messages = buildTranslationMessages(profile, targetZh, blocks);
  const sys = messages[0].content;
  assert.match(sys, /页面画像/);
  assert.match(sys, /免疫学/);
  assert.match(sys, /肠道微生物组/);
  assert.match(sys, /学术严谨/);
  assert.match(sys, /目标语言固定为 简体中文/);
  assert.match(sys, /不要回答它们/);
  assert.match(messages[1].content, /The gut microbiome trains immune cells\./);
  assert.match(messages[1].content, /"id":\s*"b1"/);
  assert.doesNotMatch(sys, /## 当前批次的帖子语境/);
  assert.match(sys, /当前内容类型：普通信息页/);
  assert.match(sys, /不要自行编造“官方名称”/);
});

test('mixed target-language page tells the translator why foreign fragments still need translating', () => {
  const base = normalizeProfile(sampleAnalysisJson(), { target: targetZh });
  const mixed = buildTranslationMessages(base, targetZh, [{ id: 'b1', text: 'From the community' }]);
  assert.doesNotMatch(mixed[0].content, /本页主体语言已经是目标语言/);
  base.languageRoutingLocal = true;
  const local = buildTranslationMessages(base, targetZh, [{ id: 'b1', text: 'From the community' }]);
  assert.match(local[0].content, /本页主体语言已经是目标语言/);
  assert.match(local[0].content, /只包含本地检测出的外语片段/);
  assert.match(local[0].content, /不要因为页面画像里的源语言与目标语言相同而原样返回或跳过/);
});

test('feed prompt is per-post, colloquial and carries verified term research', () => {
  const raw = {
    contentMode: 'feed',
    origin: { siteName: 'Loop', publisher: 'Loop', sourceType: '社交信息流平台', evidence: '' },
    pageType: '信息流',
    domain: { label: '多社区信息流', path: '社交平台 > 综合社区信息流' },
    topic: '编程幽默与浏览器扩展', articleTitle: 'Loop 首页信息流',
    sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
    register: '网络社区口语', audience: '社区用户', summary: '',
    terminology: [],
    translationStrategy: '逐帖口语化，保留梗和缩写。',
    feed: {
      platform: 'social_feed', overallTone: '轻松口语', defaultGuidance: '不写成说明书。',
      groups: [{
        id: 'g1', community: 'r/ProgrammerHumor', domainLabel: '编程幽默', domainPath: '软件工程 > 开发者幽默',
        tone: '自嘲玩梗', guidance: '标题短、有网感。',
        terminology: [{
          source: 'MV3', type: 'abbreviation', target: 'MV3', officialTarget: 'Manifest V3',
          communityTarget: 'MV3', keepOriginal: true, note: '社区缩写', evidence: '官方名称 Manifest V3',
          confidence: 'high',
        }],
      }],
    },
  };
  const feedProfile = normalizeProfile(raw, { target: targetZh });
  const feed = {
    platform: 'social_feed', overallTone: '轻松口语', defaultGuidance: '不写成说明书。',
    groups: [{
      id: 'g1', community: 'r/ProgrammerHumor', title: 'When the code works on the first try',
      flair: 'Meme', postType: 'image', linkHost: '', domainLabel: '编程幽默',
      domainPath: '软件工程 > 开发者幽默', tone: '自嘲玩梗', guidance: '标题短、有网感。',
      terminology: feedProfile.feed.groups[0].terminology,
    }],
  };
  const messages = buildTranslationMessages(
    feedProfile, targetZh,
    [{ id: 'yy-b1', text: 'When the code works on the first try', groupId: 'g1' }],
    { feed },
  );
  const sys = messages[0].content;
  assert.match(sys, /当前内容类型：信息流/);
  assert.match(sys, /口语化/);
  assert.match(sys, /网感/);
  assert.match(sys, /不要写成新闻稿/);
  assert.match(sys, /## 当前批次的帖子语境/);
  assert.match(sys, /r\/ProgrammerHumor/);
  assert.match(sys, /When the code works on the first try/);
  assert.match(sys, /编程幽默/);
  assert.match(sys, /官方译名：Manifest V3/);
  assert.match(sys, /社区常用：MV3/);
  assert.match(sys, /保留原文/);
  assert.match(sys, /不要自行编造“官方名称”/);
  assert.match(messages[1].content, /"groupId": "g1"/);
  assert.match(messages[1].content, /"contentMode": "feed"/);
});

test('comment back-translation target is the page source language, not the UI target', () => {
  const profile = normalizeProfile(sampleAnalysisJson(), { target: targetZh });
  const messages = buildCommentMessages(profile, profile.sourceLanguage, '这个结果很有意思，能重复验证吗？');
  assert.match(messages[0].content, /目标语言固定为页面源语言：英语（English）/);
  assert.match(messages[0].content, /alreadyTarget/);
  assert.match(messages[1].content, /能重复验证吗/);
  assert.doesNotMatch(messages[0].content, /目标语言固定为页面源语言：简体中文/);
});

test('blocks are chunked without dropping or reordering items', () => {
  const blocks = [
    { id: 'a', text: '1111' }, { id: 'b', text: '2222' }, { id: 'c', text: '3333' },
    { id: 'd', text: '4444' }, { id: 'e', text: '5555' },
  ];
  const chunks = chunkBlocks(blocks, { maxChars: 8, maxBlocks: 10 });
  assert.deepEqual(chunks.map((c) => c.map((b) => b.id)), [['a', 'b'], ['c', 'd'], ['e']]);
  const huge = chunkBlocks([{ id: 'x', text: 'x'.repeat(50) }, { id: 'y', text: 'y' }], { maxChars: 10 });
  assert.deepEqual(huge.map((c) => c.map((b) => b.id)), [['x'], ['y']]);
});

test('feed batches never mix two independent posts', () => {
  const blocks = [
    { id: '1', text: 'aaa', groupId: 'g1' }, { id: '2', text: 'bbb', groupId: 'g1' },
    { id: '3', text: 'ccc', groupId: 'g2' }, { id: '4', text: 'ddd', groupId: 'g2' },
    { id: '5', text: 'eee', groupId: 'g3' },
  ];
  const chunks = chunkBlocks(blocks, { maxChars: 500, maxBlocks: 18 });
  assert.deepEqual(chunks.map((c) => c.map((b) => b.id)), [['1', '2'], ['3', '4'], ['5']]);
  // Non-feed blocks (no groupId) keep the previous packing behaviour.
  const plain = chunkBlocks(blocks.map(({ groupId, ...b }) => b), { maxChars: 500 });
  assert.deepEqual(plain.map((c) => c.map((b) => b.id)), [['1', '2', '3', '4', '5']]);
});

test('local language routing: reliable CLD beats hint, hint is the fallback', () => {
  const zhCld = { isReliable: true, languages: [{ language: 'zh-CN', percentage: 98 }, { language: 'en', percentage: 2 }] };
  assert.deepEqual(choosePrimaryLanguage(zhCld, 'en'), {
    code: 'zh-CN', key: 'zh-hans', source: 'cld', percentage: 98,
  });
  const hint = choosePrimaryLanguage(null, 'zh-TW');
  assert.equal(hint.key, 'zh-hant');
  assert.equal(hint.source, 'hint');
  assert.equal(targetKeyFor(targetZh), 'zh-hans');
  assert.equal(targetKeyFor(resolveTarget({ targetLanguage: 'zh-TW' })), 'zh-hant');
  // Unknown custom language names never equal a CLD key, so they safely fall
  // back to the normal analyst/translation pipeline.
  assert.equal(targetKeyFor(resolveTarget({ targetLanguage: '__custom__', customTarget: '文言文' })), '文言文');
  assert.equal(normalizeDetectedLanguages(null), null);
});

test('local language routing keeps foreign fragments but drops same-language blocks', () => {
  const zhCld = (pct) => ({ isReliable: true, languages: [{ language: 'zh-CN', percentage: pct }] });
  const enCld = (pct) => ({ isReliable: true, languages: [{ language: 'en', percentage: pct }] });
  const zhText = '这是一个中文段落，用来测试本地语言检测和外语片段补译。';
  const enText = 'I tried this approach in my own extension and the result was much better than expected.';
  assert.equal(blockNeedsTranslation(zhText, zhCld(98), 'zh-hans', true), false);
  assert.equal(blockNeedsTranslation(enText, enCld(99), 'zh-hans', true), true);
  assert.equal(blockNeedsTranslation(zhText, null, 'zh-hans', true), false);
  assert.equal(blockNeedsTranslation(enText, null, 'zh-hans', true), true);
  assert.equal(blockNeedsTranslation(enText, enCld(99), 'zh-hans', false), true);
  assert.equal(blockNeedsTranslation('From the community', {
    isReliable: false, languages: [{ language: 'en', percentage: 99 }],
  }, 'zh-hans', true), true);
  assert.equal(blockNeedsTranslation('こんにちは、今日はいい天気ですね。', null, 'zh-hans', true), true);
  assert.equal(blockNeedsTranslation('今天天气很好，我们出去走走吧。', {
    isReliable: true, languages: [{ language: 'zh-CN', percentage: 97 }],
  }, 'zh-hans', true), false);
  // English target should keep its own blocks and pick up Chinese ones.
  assert.equal(blockNeedsTranslation(enText, enCld(99), 'en', true), false);
  assert.equal(blockNeedsTranslation(zhText, null, 'en', true), true);
  // Latin target with a reliable non-target CLD result (e.g. a Spanish comment).
  assert.equal(blockNeedsTranslation('Gracias por compartir, esto es muy interesante.', {
    isReliable: true, languages: [{ language: 'es', percentage: 94 }],
  }, 'en', true), true);
});

test('target-language blocks are dropped even when the page-level primary language differs', () => {
  const zhText = '这是一个中文段落，用来测试外语片段补译和混合页面筛选。';
  const enText = 'This English description should still be translated on a mixed-language page.';
  // The page may be detected as English (GitHub UI), while individual blocks
  // are already Chinese. The fourth argument is irrelevant: filtering is now
  // per-block for every page.
  assert.equal(blockNeedsTranslation(zhText, null, 'zh-hans', false), false);
  assert.equal(blockNeedsTranslation(enText, null, 'zh-hans', false), true);
  // A Chinese sentence listing language endonyms in other scripts is still
  // Chinese when Han is clearly the dominant script.
  const languageList = '内置 16 种目标语言：简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español、Português、Italiano、Русский、العربية、Tiếng Việt, ไทย, Bahasa Indonesia, Türkçe。';
  assert.equal(blockNeedsTranslation(languageList, {
    isReliable: false, languages: [{ language: 'zh-CN', percentage: 33 }],
  }, 'zh-hans'), false);
});
