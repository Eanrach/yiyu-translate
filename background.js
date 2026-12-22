import {
  CONFIG_KEY,
  DEFAULT_CONFIG,
  sanitizeConfig,
  hasApiConfig,
  publicConfig,
} from './lib/config.js';
import { resolveTarget, isSameLanguage, targetPromptName } from './lib/languages.js';
import {
  normalizeEndpoint,
  chatCompletion,
  LLMError,
  testMessages,
} from './lib/endpoint.js';
import {
  buildAnalystMessages,
  buildTranslationMessages,
  buildRetryMissingMessages,
  buildCommentMessages,
} from './lib/prompts.js';
import {
  parseAnalysisResponse,
  parseTranslationsResponse,
  parseCommentResponse,
  buildHeuristicProfile,
  targetIdentity,
  ResponseParseError,
} from './lib/parsing.js';
import { chunkBlocks } from './lib/batching.js';
import {
  choosePrimaryLanguage,
  normalizeDetectedLanguages,
  targetKeyFor,
  blockNeedsTranslation,
} from './lib/language-routing.js';

const TAB_STATE_PREFIX = 'yiyu_tab_state_';
const RECENT_PROFILE_STORAGE_KEY = 'yiyu_recent_profiles_v1';
const RECENT_PROFILE_TTL_MS = 15 * 60 * 1000;
const RECENT_PROFILE_LIMIT = 24;
const tabStates = new Map(); // tabId -> background-controlled tab status
const profiles = new Map(); // tabId -> { url, targetKey, profile }
const jobs = new Map(); // tabId -> active job
const inputAnalysisTasks = new Map();
const recentProfiles = new Map(); // profile cache key -> { at, profile }
let recentProfilesInitialized = false;
let recentProfilesLoading = null;

let jobSeq = 0;
// Fallback for older stored configs that do not yet have translationConcurrency.
const TRANSLATION_CONCURRENCY = 4;

function now() {
  return Date.now();
}

function newJobId() {
  jobSeq += 1;
  return `job_${now().toString(36)}_${jobSeq}`;
}

function emptyProgress() {
  return { done: 0, total: 0, percent: 0 };
}

function emptyState(url = '') {
  return {
    url,
    status: 'idle',
    profile: null,
    target: null,
    progress: emptyProgress(),
    error: null,
    notice: '',
    jobId: null,
    editorCount: 0,
    languageDecision: null,
    incremental: false,
    incrementalCount: 0,
    discourseSite: false,
    updatedAt: now(),
  };
}

function snapshot(state) {
  return state ? JSON.parse(JSON.stringify(state)) : null;
}

function serializeTarget(target) {
  return {
    code: target.code,
    name: target.name,
    english: target.english,
    isCustom: !!target.isCustom,
  };
}

function cleanTarget(target) {
  if (!target || typeof target !== 'object') return null;
  return {
    code: String(target.code || ''),
    name: String(target.name || ''),
    english: String(target.english || ''),
    isCustom: target.isCustom === true,
  };
}

function errorInfo(error) {
  if (error instanceof LLMError) {
    return { code: error.code || 'LLM_ERROR', message: error.message, status: error.status || 0 };
  }
  if (error instanceof ResponseParseError || error?.code === 'RESPONSE_PARSE') {
    return { code: 'RESPONSE_PARSE', message: error.message || '模型返回格式异常。' };
  }
  const message = String(error?.message || '未知错误');
  return { code: String(error?.code || 'UNKNOWN'), message };
}

function isParseFailure(error) {
  return error instanceof ResponseParseError || error?.code === 'RESPONSE_PARSE' || error?.name === 'ResponseParseError';
}

function friendlyTabError(error) {
  const raw = String(error?.message || error || '');
  if (/Receiving end does not exist|Could not establish connection/i.test(raw)) {
    return new LLMError('PAGE_UNREACHABLE', '无法连接到此页面的翻译脚本。请刷新页面后重试，或换一个普通网页。');
  }
  return error instanceof Error ? error : new Error(raw || '页面通信失败');
}

function supportsUrl(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) {
    return { supported: false, reason: '浏览器内置页面、本地文件或扩展页面暂不支持翻译，请在普通 http/https 网页上使用。' };
  }
  if (/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(url)) {
    return { supported: false, reason: 'Chrome 应用商店页面受浏览器保护，无法注入翻译脚本。' };
  }
  return { supported: true, reason: '' };
}

async function loadConfig() {
  try {
    const stored = await chrome.storage.local.get(CONFIG_KEY);
    return sanitizeConfig(stored[CONFIG_KEY] || DEFAULT_CONFIG);
  } catch {
    return sanitizeConfig(DEFAULT_CONFIG);
  }
}

async function getTabFromId(tabId) {
  try {
    return await chrome.tabs.get(Number(tabId));
  } catch {
    return null;
  }
}

function stateKey(tabId) {
  return `${TAB_STATE_PREFIX}${tabId}`;
}

async function persistState(tabId, state) {
  try {
    await chrome.storage.session.set({ [stateKey(tabId)]: snapshot(state) });
  } catch {
    // storage.session is a convenience cache; in-memory state still works if it fails.
  }
}

async function clearPersistedState(tabId) {
  try {
    await chrome.storage.session.remove(stateKey(tabId));
  } catch {
    // ignore
  }
}

function badgeForState(state) {
  if (!state) return { text: '', color: '#0F7C68', title: '译域 · 领域感知网页翻译' };
  switch (state.status) {
    case 'analyzing':
      return { text: '…', color: '#0F7C68', title: '译域 · 正在研判页面领域' };
    case 'translating':
      return {
        text: state.progress?.percent ? `${Math.min(99, state.progress.percent)}%` : '…',
        color: '#0F7C68',
        title: '译域 · 正在翻译页面',
      };
    case 'done':
      return { text: '译', color: '#0F7C68', title: '译域 · 翻译完成' };
    case 'error':
      return { text: '!', color: '#B4472D', title: '译域 · 翻译失败' };
    case 'skipped':
      return { text: '–', color: '#6C7C76', title: '译域 · 无需翻译' };
    default:
      return { text: '', color: '#0F7C68', title: '译域 · 领域感知网页翻译' };
  }
}

function updateBadge(tabId, state) {
  if (!chrome.action?.setBadgeText) return;
  const badge = badgeForState(state);
  chrome.action.setBadgeText({ tabId, text: badge.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }).catch(() => {});
  chrome.action.setTitle({ tabId, title: badge.title }).catch(() => {});
}

function broadcastState(tabId, state) {
  try {
    chrome.runtime.sendMessage({ type: 'YY_TAB_STATE', tabId, state: snapshot(state) }).catch(() => {});
  } catch {
    // popup may be closed; that's expected
  }
}

async function sendToContent(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    throw friendlyTabError(error);
  }
}

async function sendJobUpdate(tabId, state) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'YY_JOB_UPDATE', state: snapshot(state) });
  } catch {
    // Content script may be gone (navigation); job state is still in the popup.
  }
}

async function updateTabState(tabId, patch, { content = false, broadcast = true, persist = true } = {}) {
  const previous = tabStates.get(tabId) || emptyState();
  const next = {
    ...previous,
    ...(typeof patch === 'function' ? patch(previous) : patch),
    updatedAt: now(),
  };
  tabStates.set(tabId, next);
  if (persist) void persistState(tabId, next);
  updateBadge(tabId, next);
  if (broadcast) broadcastState(tabId, next);
  if (content) void sendJobUpdate(tabId, next);
  return next;
}

async function ensureTabStateLoaded(tabId, url = '') {
  let state = tabStates.get(tabId);
  if (state) return state;
  try {
    const key = stateKey(tabId);
    const stored = await chrome.storage.session.get(key);
    state = stored[key] || null;
  } catch {
    state = null;
  }
  if (!state) state = emptyState(url);
  state = {
    ...emptyState(state.url || url),
    ...state,
    progress: { ...emptyProgress(), ...(state.progress || {}) },
    profile: state.profile || null,
    error: state.error || null,
    target: cleanTarget(state.target),
  };
  // A service worker can be suspended/restarted while a job was in flight.
  if ((state.status === 'analyzing' || state.status === 'translating') && !jobs.has(tabId)) {
    state.status = 'error';
    state.error = { code: 'INTERRUPTED', message: '翻译过程中断，请重试。' };
    state.jobId = null;
  }
  if (!state.url && url) state.url = url;
  tabStates.set(tabId, state);
  if (state.profile && state.url) {
    const targetKey = state.target ? targetIdentity(state.target) : (state.profile.targetKey || '');
    profiles.set(tabId, { url: state.url, targetKey, profile: state.profile });
  }
  return state;
}

function evidenceFingerprint(evidence) {
  const parts = [
    evidence?.titles?.h1 || '',
    evidence?.titles?.documentTitle || '',
    String(evidence?.excerpt || '').slice(0, 1600),
    evidence?.feed?.isFeed === true
      ? (evidence.feed.items || []).map((item) => `${item.id || ''}:${item.title || ''}`).join('|')
      : '',
  ];
  const input = parts.join('\n');
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function recentProfileKey(url, target, evidence) {
  const normalizedUrl = String(url || '').split('#')[0]
    .replace(/(\/t\/[^/]+\/\d+)\/\d+\/?$/i, '$1');
  return `${targetIdentity(target)}\n${normalizedUrl}\n${evidenceFingerprint(evidence)}`;
}

function ensureRecentProfilesLoaded() {
  if (recentProfilesInitialized) return Promise.resolve();
  if (recentProfilesLoading) return recentProfilesLoading;
  recentProfilesLoading = (async () => {
    try {
      const stored = await chrome.storage.session.get(RECENT_PROFILE_STORAGE_KEY);
      const rows = stored?.[RECENT_PROFILE_STORAGE_KEY];
      if (Array.isArray(rows)) {
        const cutoff = now() - RECENT_PROFILE_TTL_MS;
        for (const row of rows.slice(0, RECENT_PROFILE_LIMIT)) {
          if (row?.key && row.profile && Number(row.at) >= cutoff) {
            recentProfiles.set(row.key, { at: Number(row.at), profile: row.profile });
          }
        }
      }
    } catch {
      // Session storage is a cache only; analysis still works without it.
    } finally {
      recentProfilesInitialized = true;
      recentProfilesLoading = null;
    }
  })();
  return recentProfilesLoading;
}

async function persistRecentProfiles() {
  try {
    const rows = [...recentProfiles.entries()].map(([key, entry]) => ({
      key,
      at: entry.at,
      profile: entry.profile,
    }));
    await chrome.storage.session.set({ [RECENT_PROFILE_STORAGE_KEY]: rows });
  } catch {
    // ignore; this is only a speed cache
  }
}

function clearRecentProfiles() {
  recentProfiles.clear();
  recentProfilesInitialized = true;
  try {
    void chrome.storage.session.remove(RECENT_PROFILE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function getRecentProfile(url, target, evidence) {
  if (!evidence) return null;
  await ensureRecentProfilesLoaded();
  const key = recentProfileKey(url, target, evidence);
  const entry = recentProfiles.get(key);
  if (!entry) return null;
  if (now() - entry.at > RECENT_PROFILE_TTL_MS) {
    recentProfiles.delete(key);
    void persistRecentProfiles();
    return null;
  }
  return JSON.parse(JSON.stringify(entry.profile));
}

async function rememberRecentProfile(url, target, evidence, profile) {
  if (!profile || profile.heuristic) return;
  await ensureRecentProfilesLoaded();
  const key = recentProfileKey(url, target, evidence);
  recentProfiles.delete(key);
  recentProfiles.set(key, { at: now(), profile: JSON.parse(JSON.stringify(profile)) });
  while (recentProfiles.size > RECENT_PROFILE_LIMIT) {
    recentProfiles.delete(recentProfiles.keys().next().value);
  }
  await persistRecentProfiles();
}

async function getCachedProfile(tabId, url, target, evidence = null) {
  const targetKey = targetIdentity(target);
  const cached = profiles.get(tabId);
  if (cached && cached.url === url && cached.targetKey === targetKey && cached.profile) {
    return cached.profile;
  }
  const state = tabStates.get(tabId);
  if (state?.url === url && state.profile && state.target && targetIdentity(state.target) === targetKey) {
    profiles.set(tabId, { url, targetKey, profile: state.profile });
    return state.profile;
  }
  const recent = await getRecentProfile(url, target, evidence);
  if (recent) {
    profiles.set(tabId, { url, targetKey, profile: recent });
    return recent;
  }
  return null;
}

function cacheProfile(tabId, url, target, profile) {
  profile.targetKey = targetIdentity(target);
  profile.targetName = targetPromptName(target);
  profiles.set(tabId, { url, targetKey: profile.targetKey, profile });
  return profile;
}

function applyContentMode(profile, evidence) {
  const isFeed = evidence?.feed?.isFeed === true;
  profile.contentMode = isFeed ? 'feed' : 'article';
  if (isFeed) {
    if (!profile.feed || typeof profile.feed !== 'object') {
      profile.feed = { platform: '', overallTone: '', defaultGuidance: '', groups: [] };
    }
    if (!profile.feed.platform) profile.feed.platform = String(evidence.feed.platform || '').slice(0, 60);
    if (!Array.isArray(profile.feed.groups)) profile.feed.groups = [];
    // If the analyst omitted a group, surface the local metadata for it. The
    // translation prompt merges these entries with extraction.feed anyway.
    const known = new Set(profile.feed.groups.map((g) => g.id));
    for (const item of (Array.isArray(evidence.feed.items) ? evidence.feed.items : [])) {
      if (item?.id && !known.has(item.id)) {
        known.add(item.id);
        profile.feed.groups.push({
          id: item.id,
          community: item.community || '',
          domainLabel: '',
          domainPath: '',
          tone: profile.feed.overallTone || '',
          guidance: '',
          terminology: [],
        });
      }
    }
  } else {
    profile.feed = null;
  }
  return profile;
}

async function callAnalyst(evidence, target, signal) {
  let lastParseError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const messages = buildAnalystMessages(evidence, target);
    if (attempt > 0) {
      messages[1].content += '\n\n上一次输出无法解析为符合要求的 JSON。请务必只输出一个合法 JSON 对象，不要 Markdown 代码围栏或任何额外文字。';
    }
    const cfg = await loadConfig();
    if (!hasApiConfig(cfg)) {
      throw new LLMError('CONFIG_REQUIRED', '请先配置模型 Endpoint 与模型名。');
    }
    const { content } = await chatCompletion({
      endpoint: cfg.endpoint,
      model: cfg.model,
      apiKey: cfg.apiKey,
      messages,
      timeoutMs: attempt === 0 ? 150_000 : 90_000,
      maxRetries: attempt === 0 ? 2 : 1,
      signal,
    });
    try {
      return applyContentMode(parseAnalysisResponse(content, { target }), evidence);
    } catch (error) {
      if (isParseFailure(error)) {
        lastParseError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastParseError || new ResponseParseError('页面研判结果无法解析。');
}

async function analyzeWithFallback(evidence, target, signal = null) {
  try {
    return await callAnalyst(evidence, target, signal);
  } catch (error) {
    if (shouldFallbackAnalysis(error)) {
      const fallback = buildHeuristicProfile(evidence, target);
      fallback.heuristic = true;
      fallback.fallbackReason = error?.code || 'RESPONSE_PARSE';
      return applyContentMode(fallback, evidence);
    }
    throw error;
  }
}

function shouldFallbackAnalysis(error) {
  if (isParseFailure(error)) return true;
  if (!(error instanceof LLMError)) return false;
  // Auth/config mistakes will also break translation, so fail fast and show
  // the real error. Slow or temporarily failing analyst calls, however, must
  // not strand the whole page: a local page brief can still drive translation.
  if (['AUTH', 'CONFIG_REQUIRED', 'MODEL_MISSING', 'ENDPOINT_INVALID', 'TARGET_INVALID', 'ABORTED'].includes(error.code)) {
    return false;
  }
  if (error.code === 'HTTP_ERROR' && error.status === 404) return false;
  return true;
}

async function getInputProfile(tabId, url, target, evidence) {
  const cached = await getCachedProfile(tabId, url, target, evidence);
  if (cached) return { profile: cached, fromCache: true };
  const key = `${tabId}|${url}|${targetIdentity(target)}`;
  if (inputAnalysisTasks.has(key)) {
    return { profile: await inputAnalysisTasks.get(key), fromCache: false };
  }
  const task = (async () => {
    const profile = await analyzeWithFallback(evidence, target, null);
    const stored = cacheProfile(tabId, url, target, profile);
    if (!stored.heuristic) void rememberRecentProfile(url, target, evidence, stored);
    return stored;
  })();
  inputAnalysisTasks.set(key, task);
  task.finally(() => {
    if (inputAnalysisTasks.get(key) === task) inputAnalysisTasks.delete(key);
  }).catch(() => {});
  const profile = await task;
  return { profile, fromCache: false };
}

function detectLanguageLocal(text) {
  return new Promise((resolve) => {
    const input = String(text || '').slice(0, 64000);
    if (!input.trim() || !chrome?.i18n?.detectLanguage) {
      resolve(null);
      return;
    }
    try {
      chrome.i18n.detectLanguage(input, (result) => {
        // Reading lastError prevents "Unchecked runtime.lastError" noise.
        void chrome.runtime.lastError;
        resolve(result || null);
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * Decide locally whether translation is needed before any analyst call.
 * - Target-language-primary page with no foreign blocks: skipAll=true (zero LLM calls).
 * - Any page, including mixed-language pages whose primary language is not the
 *   target: drop blocks that are already in the target language. English UI
 *   around Chinese GitHub descriptions, for example, must not retranslate the
 *   Chinese descriptions.
 * - Foreign blocks still go through the normal analyst/translation pipeline.
 */
async function planLanguageRouting(evidence, blocks, target) {
  const targetKey = targetKeyFor(target);
  const empty = {
    available: false, primary: null, primaryIsTarget: false, skipAll: false,
    blocks, totalBlocks: blocks.length, selectedBlocks: blocks.length, skippedBlocks: 0,
  };
  if (!targetKey || !Array.isArray(blocks) || !blocks.length) return empty;
  try {
    const sampleParts = [
      evidence?.titles?.documentTitle,
      evidence?.titles?.h1,
      ...(Array.isArray(evidence?.headings) ? evidence.headings.slice(0, 8) : []),
      String(evidence?.excerpt || '').slice(0, 4500),
    ].filter(Boolean);
    const pageSample = sampleParts.join('\n').slice(0, 12000);
    const pageCld = await detectLanguageLocal(pageSample);
    const pageDet = normalizeDetectedLanguages(pageCld);
    const primary = choosePrimaryLanguage(pageDet, evidence?.language?.code || evidence?.language?.htmlLang || '');
    if (!primary) return { ...empty, primary: null };
    const primaryIsTarget = primary.key === targetKey;
    const detections = await Promise.all(blocks.map((block) => detectLanguageLocal(block.text)));
    const kept = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const det = normalizeDetectedLanguages(detections[i]);
      if (blockNeedsTranslation(blocks[i].text, det, targetKey, true)) kept.push(blocks[i]);
    }
    return {
      available: true,
      primary,
      primaryIsTarget,
      skipAll: kept.length === 0,
      blocks: kept,
      totalBlocks: blocks.length,
      selectedBlocks: kept.length,
      skippedBlocks: blocks.length - kept.length,
    };
  } catch {
    return { ...empty, available: false };
  }
}

function routingSummary(plan, blocks, target) {
  if (!plan?.available) return null;
  const selectedBlocks = plan.skipAll ? 0 : plan.blocks.length;
  const skippedBlocks = blocks.length - selectedBlocks;
  const decision = plan.skipAll
    ? (plan.primaryIsTarget ? 'skip_same_language' : 'skip_target_language_blocks')
    : (plan.primaryIsTarget
      ? 'mixed_foreign_fragments'
      : (skippedBlocks > 0 ? 'filtered_target_language_blocks' : 'translate_page'));
  return {
    local: true,
    primaryLanguage: plan.primary?.code || '',
    primaryLanguageKey: plan.primary?.key || '',
    primarySource: plan.primary?.source || '',
    targetLanguage: target?.name || target?.code || '',
    targetLanguageKey: targetKeyFor(target),
    primaryIsTarget: !!plan.primaryIsTarget,
    totalBlocks: blocks.length,
    selectedBlocks,
    skippedBlocks,
    decision,
  };
}

function isCurrentJob(job) {
  return jobs.get(job.tabId)?.id === job.id;
}

function abortJob(tabId) {
  const job = jobs.get(tabId);
  if (job) {
    job.controller.abort();
    jobs.delete(tabId);
  }
}

function abortAllJobs() {
  for (const job of jobs.values()) job.controller.abort();
  jobs.clear();
}

/**
 * Translate a batch with the profile-aware instruction. Missing ids and
 * non-JSON replies are retried without re-sending already translated ids.
 */
function inlineMarkerSignature(text) {
  const markers = String(text || '').match(/⟦\s*\/?\s*YY\d{4,12}\s*[LK]\s*\d+\s*⟧/g) || [];
  return markers.map((marker) => marker.replace(/\s+/g, '')).sort().join('|');
}

function inlineMarkersPreserved(source, translated) {
  if (!/⟦\s*YY\d{4,12}\s*[LK]\s*\d+\s*⟧/.test(String(source || ''))) return true;
  return inlineMarkerSignature(source) === inlineMarkerSignature(translated);
}

async function translateBatch(cfg, profile, target, blocks, feedContext, signal) {
  const collected = new Map();
  let missing = blocks.slice();
  let attempts = 0;
  let parseFailures = 0;
  let markerRetry = false;
  while (missing.length && attempts < 3) {
    attempts += 1;
    const messages = attempts === 1
      ? buildTranslationMessages(profile, target, missing, { feed: feedContext })
      : buildRetryMissingMessages(profile, target, missing, { feed: feedContext });
    if (parseFailures > 0) {
      messages[1].content += '\n\n重要：上一次回复不是合法 JSON。这一次务必只输出合法 JSON 对象，不要代码围栏或解释文字。';
    }
    if (markerRetry) {
      messages[1].content += '\n\n重要：上一次回复没有完整保留源文本的行内标记。必须原样保留每个 ⟦YY数字前缀L编号⟧、⟦/YY数字前缀L编号⟧、⟦YY数字前缀K编号⟧、⟦/YY数字前缀K编号⟧ 标记及其中的原文字，不能遗漏、增改或换成 Markdown/HTML。L 标记内只翻译文字，K 标记内原样保留。请重新只输出这些 id 的合法 JSON 译文。';
    }
    const { content } = await chatCompletion({
      endpoint: cfg.endpoint,
      model: cfg.model,
      apiKey: cfg.apiKey,
      messages,
      timeoutMs: 120_000,
      maxRetries: 2,
      signal,
    });
    let map;
    try {
      map = parseTranslationsResponse(content);
      parseFailures = 0;
    } catch (error) {
      if (isParseFailure(error) && parseFailures < 1) {
        parseFailures += 1;
        continue;
      }
      throw error;
    }
    let retryForMarkers = false;
    for (const block of missing) {
      const translated = map.get(block.id);
      if (typeof translated !== 'string' || !translated.trim()) continue;
      if (!inlineMarkersPreserved(block.text, translated) && attempts < 2) {
        retryForMarkers = true;
        continue;
      }
      collected.set(block.id, translated.trim());
    }
    missing = missing.filter((block) => !collected.has(block.id));
    markerRetry = retryForMarkers;
  }
  if (missing.length) {
    throw new LLMError('INCOMPLETE_TRANSLATION', `模型没有返回全部文本块的译文（仍缺 ${missing.length} 块），请重试。`);
  }
  return blocks.map((block) => ({ id: block.id, text: collected.get(block.id) }));
}

function normalizeBlocks(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const result = [];
  for (const item of raw.slice(0, 3000)) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 40) : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!id || !text || seen.has(id) || text.length > 8000) continue;
    seen.add(id);
    const groupId = typeof item.groupId === 'string' ? item.groupId.trim().slice(0, 40) : '';
    result.push(groupId ? { id, text, groupId } : { id, text });
  }
  return result;
}

function buildFeedContext(profile, feed, blocks) {
  if (!profile || profile.contentMode !== 'feed') return null;
  const localGroups = new Map((Array.isArray(feed?.groups) ? feed.groups : [])
    .filter((g) => g && g.id).map((g) => [g.id, g]));
  const analystGroups = new Map((Array.isArray(profile.feed?.groups) ? profile.feed.groups : [])
    .filter((g) => g && g.id).map((g) => [g.id, g]));
  const ids = [];
  for (const block of blocks) {
    if (block.groupId && !ids.includes(block.groupId)) ids.push(block.groupId);
  }
  const groups = ids.map((id) => {
    const local = localGroups.get(id) || {};
    const analyst = analystGroups.get(id) || {};
    return {
      id,
      community: local.community || analyst.community || '',
      title: local.title || '',
      flair: local.flair || '',
      postType: local.postType || '',
      linkHost: local.linkHost || '',
      domainLabel: analyst.domainLabel || '',
      domainPath: analyst.domainPath || '',
      tone: analyst.tone || profile.feed?.overallTone || '',
      guidance: analyst.guidance || profile.feed?.defaultGuidance || '',
      terminology: Array.isArray(analyst.terminology) ? analyst.terminology : [],
    };
  });
  return {
    platform: feed?.platform || profile.feed?.platform || '',
    overallTone: profile.feed?.overallTone || '',
    defaultGuidance: profile.feed?.defaultGuidance || '',
    groups,
  };
}

function heuristicNoticeText(profile) {
  if (!profile?.heuristic) return '';
  if (profile.languageRoutingLocal) return '';
  switch (profile.fallbackReason) {
    case 'TIMEOUT':
      return '模型研判超时，已使用本地规则画像继续翻译。';
    case 'NETWORK':
      return '无法连接模型服务完成研判，已使用本地规则画像继续翻译。';
    case 'RESPONSE_PARSE':
      return '模型研判结果格式异常，本次已使用本地规则画像完成翻译。';
    default:
      return '模型研判暂时失败，本次已使用本地规则画像完成翻译。';
  }
}

async function translateJobBlocks(job, cfg, profile, target, blocks, jobFeed, notice, languageDecision, {
  incremental = false,
  baseProgress = null,
} = {}) {
  const { tabId } = job;
  const baseDone = Math.max(0, Number(baseProgress?.done) || 0);
  const baseTotal = Math.max(0, Number(baseProgress?.total) || 0);
  const total = baseTotal + blocks.length;
  const applyProgress = (done, percentCap = 99) => {
    const overallDone = Math.min(baseDone + done, total);
    return {
      done: overallDone,
      total,
      percent: total ? Math.min(percentCap, Math.round((overallDone / total) * 100)) : 100,
    };
  };

  await updateTabState(tabId, {
    status: 'translating',
    jobId: job.id,
    profile,
    target: serializeTarget(target),
    progress: applyProgress(0),
    error: null,
    notice,
    ...(languageDecision ? { languageDecision } : {}),
    incremental,
    incrementalCount: incremental ? blocks.length : 0,
  }, { content: true });

  const batches = chunkBlocks(blocks);
  let cursor = 0;
  let doneCount = 0;
  let firstError = null;

  async function worker() {
    while (isCurrentJob(job)) {
      if (firstError || job.controller.signal.aborted) return;
      const batch = batches[cursor];
      cursor += 1;
      if (!batch) return;
      try {
        const entries = await translateBatch(
          cfg, profile, target, batch, buildFeedContext(profile, jobFeed, batch), job.controller.signal,
        );
        if (!isCurrentJob(job) || job.controller.signal.aborted) return;
        const applied = await sendToContent(tabId, {
          type: 'YY_APPLY_TRANSLATIONS',
          jobId: job.id,
          translations: entries,
          target: serializeTarget(target),
        });
        if (!applied?.ok) throw new LLMError('APPLY_FAILED', applied?.error || '译文未能写入页面。');
        doneCount += entries.length;
        await updateTabState(tabId, {
          status: 'translating',
          progress: applyProgress(doneCount),
        }, { content: true });
      } catch (error) {
        if (!firstError && !job.controller.signal.aborted) {
          firstError = error;
          job.controller.abort();
        }
        return;
      }
    }
  }

  const concurrency = Math.max(
    1,
    Math.min(8, Number(cfg.translationConcurrency) || TRANSLATION_CONCURRENCY),
  );
  const workerCount = Math.min(concurrency, batches.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (!isCurrentJob(job)) return;
  if (firstError) throw firstError;

  await updateTabState(tabId, {
    status: 'done',
    jobId: job.id,
    profile,
    target: serializeTarget(target),
    progress: { done: total, total, percent: 100 },
    error: null,
    notice,
    ...(languageDecision ? { languageDecision } : {}),
    incremental,
    incrementalCount: incremental ? blocks.length : 0,
  }, { content: true });
}

async function runJob(job) {
  const { tabId } = job;
  let target = job.target;
  let profile = null;
  let cfg = await loadConfig();
  // Chrome MV3 workers can be stopped while an LLM request is still pending.
  // Heartbeats from the page plus this cheap API call keep the worker alive
  // during long analyses; the page heartbeat also reports a lost worker.
  const keepAliveTimer = setInterval(() => {
    try {
      const pending = chrome.runtime.getPlatformInfo?.();
      if (pending?.catch) pending.catch(() => {});
    } catch {
      // ignore
    }
  }, 20_000);
  try {
    const extraction = await sendToContent(tabId, { type: 'YY_EXTRACT_PAGE' });
    if (!extraction?.ok) {
      throw new LLMError('EXTRACT_FAILED', extraction?.error?.message || '无法读取页面内容。');
    }
    if (!isCurrentJob(job)) return;
    await updateTabState(tabId, { discourseSite: extraction.discourseSite === true });
    const extractedBlocks = normalizeBlocks(extraction.blocks);
    const extractionNotice = typeof extraction.notice === 'string' ? extraction.notice.slice(0, 300) : '';
    const jobFeed = extraction.feed?.isFeed
      ? extraction.feed
      : (extraction.evidence?.feed?.isFeed
        ? { isFeed: true, platform: extraction.evidence.feed.platform || '', groups: extraction.evidence.feed.items || [] }
        : null);
    if (!extractedBlocks.length) {
      await updateTabState(tabId, {
        status: 'skipped',
        jobId: job.id,
        profile: null,
        target: serializeTarget(target),
        progress: emptyProgress(),
        error: null,
        notice: extractionNotice || '没有在正文区域找到可翻译的文字（可能页面尚未加载完成）。',
      }, { content: true });
      return;
    }

    // Local language gate: same-target pages are skipped WITHOUT any LLM call;
    // on a target-language page with foreign comments/quotes only the foreign
    // blocks are sent to the translator.
    const languagePlan = await planLanguageRouting(extraction.evidence, extractedBlocks, target);
    const languageDecision = routingSummary(languagePlan, extractedBlocks, target);
    const localTargetPage = languagePlan.available && languagePlan.primaryIsTarget;
    // Per-block routing also applies when the page-level primary language is
    // not the target (e.g. GitHub's English chrome around Chinese text).
    const blocks = languagePlan.available ? languagePlan.blocks : extractedBlocks;
    if (!blocks.length) {
      await updateTabState(tabId, {
        status: 'skipped', jobId: job.id, profile: null, target: serializeTarget(target),
        progress: emptyProgress(), error: null,
        notice: `${localTargetPage ? '页面内容' : '可读内容'}已是${target.name}（本地语言检测，未调用模型）。`,
        languageDecision,
      }, { content: true });
      return;
    }
    let localLanguageNotice = '';
    if (localTargetPage) {
      localLanguageNotice = `页面主体已是${target.name}（本地判断）；仅翻译其中 ${blocks.length} 个外语片段。`;
    } else if (languagePlan.available && blocks.length < extractedBlocks.length) {
      localLanguageNotice = `已跳过 ${extractedBlocks.length - blocks.length} 个已是${target.name}的文本块。`;
    }

    profile = await getCachedProfile(tabId, job.url, target, extraction.evidence);
    if (!profile && localTargetPage) {
      // The page is already in the target language. Do not spend an analyst
      // round-trip on it; a local brief is enough to guide translation of the
      // foreign fragments that were locally detected above.
      profile = buildHeuristicProfile(extraction.evidence, target);
      profile.heuristic = true;
      profile.languageRoutingLocal = true;
      profile.fallbackReason = 'LOCAL_LANGUAGE_ROUTING';
      cacheProfile(tabId, job.url, target, profile);
    } else if (!profile) {
      await updateTabState(tabId, {
        status: 'analyzing',
        jobId: job.id,
        profile: null,
        target: serializeTarget(target),
        progress: { done: 0, total: blocks.length, percent: 0 },
        error: null,
        notice: '',
        languageDecision,
      }, { content: true });
      profile = await analyzeWithFallback(extraction.evidence, target, job.controller.signal);
      if (!isCurrentJob(job)) return;
      cacheProfile(tabId, job.url, target, profile);
      if (!profile.heuristic) void rememberRecentProfile(job.url, target, extraction.evidence, profile);
    }
    profile = applyContentMode(profile, extraction.evidence);
    if (localTargetPage) profile.languageRoutingLocal = true;

    // The analyst (where used) is only a fallback source-language heuristic.
    // When local routing succeeded, its decision is authoritative: a mixed
    // target-language page with selected foreign blocks must not be skipped.
    if (!languagePlan.available && isSameLanguage(target, profile.sourceLanguage?.code)) {
      await updateTabState(tabId, {
        status: 'skipped',
        jobId: job.id,
        profile,
        target: serializeTarget(target),
        progress: { done: 0, total: blocks.length, percent: 0 },
        error: null,
        notice: `页面内容已是${profile.sourceLanguage.nameZh || profile.sourceLanguage.name || target.name}，无需翻译。`,
      }, { content: true });
      return;
    }

    const heuristicNotice = heuristicNoticeText(profile);
    const baseNotice = [heuristicNotice, extractionNotice, localLanguageNotice].filter(Boolean).join(' ');
    await translateJobBlocks(
      job, cfg, profile, target, blocks, jobFeed, baseNotice, languageDecision, { incremental: false },
    );
  } catch (error) {
    if (!isCurrentJob(job)) return;
    // If the first worker failed, it aborted the shared controller. That is
    // expected; the real error is passed in firstError or caught here.
    const state = await updateTabState(tabId, {
      status: 'error',
      jobId: job.id,
      error: errorInfo(error),
      notice: '',
      ...(profile ? { profile, target: serializeTarget(target) } : { target: serializeTarget(target) }),
    }, { content: true });
    void state;
  } finally {
    clearInterval(keepAliveTimer);
    if (jobs.get(tabId)?.id === job.id) jobs.delete(tabId);
  }
}

async function runIncrementalJob(job, cfg, profile, target, blocks, jobFeed, notice, languageDecision, baseProgress) {
  const { tabId } = job;
  const keepAliveTimer = setInterval(() => {
    try {
      const pending = chrome.runtime.getPlatformInfo?.();
      if (pending?.catch) pending.catch(() => {});
    } catch {
      // ignore
    }
  }, 20_000);
  try {
    await translateJobBlocks(
      job, cfg, profile, target, blocks, jobFeed, notice, languageDecision,
      { incremental: true, baseProgress },
    );
  } catch (error) {
    if (!isCurrentJob(job)) return;
    await updateTabState(tabId, {
      status: 'error',
      jobId: job.id,
      error: errorInfo(error),
      notice: '',
      profile,
      target: serializeTarget(target),
      incremental: true,
    }, { content: true });
  } finally {
    clearInterval(keepAliveTimer);
    if (jobs.get(tabId)?.id === job.id) jobs.delete(tabId);
  }
}

/**
 * Content script calls this after infinite-scroll inserts new content (feed
 * cards, or Discourse posts uncloaked/re-rendered while scrolling). Unlike
 * startTranslation this never restores the page and never asks the analyst LLM
 * again: the cached page image and target are reused, and only the newly
 * discovered untranslated blocks are sent.
 */
async function startIncrementalTranslation(tabId) {
  if (jobs.has(tabId)) return { ok: true, started: false, busy: true };
  const cfg = await loadConfig();
  if (!hasApiConfig(cfg) || !cfg.outputEnabled) return { ok: true, started: false };
  const target = resolveTarget(cfg);
  if (target.isCustom && !target.name) return { ok: true, started: false };
  const tab = await getTabFromId(tabId);
  if (!tab) return { ok: true, started: false };
  const support = supportsUrl(tab.url);
  if (!support.supported) return { ok: true, started: false };

  const previous = await ensureTabStateLoaded(tabId, tab.url);
  if (previous.status !== 'done' || !previous.profile) {
    return { ok: true, started: false };
  }
  const previousMode = previous.profile.contentMode === 'feed' ? 'feed' : 'article';
  if (previous.target && targetIdentity(previous.target) !== targetIdentity(target)) {
    return { ok: true, started: false };
  }

  let extraction;
  try {
    extraction = await sendToContent(tabId, { type: 'YY_EXTRACT_MORE' });
  } catch {
    return { ok: true, started: false };
  }
  if (!extraction?.ok || extraction.mode !== previousMode) return { ok: true, started: false };
  const extractedBlocks = normalizeBlocks(extraction.blocks);
  if (!extractedBlocks.length) return { ok: true, started: false };

  const languagePlan = await planLanguageRouting(extraction.evidence, extractedBlocks, target);
  const languageDecision = routingSummary(languagePlan, extractedBlocks, target);
  const localTargetPage = languagePlan.available && languagePlan.primaryIsTarget;
  if (languagePlan.available && languagePlan.skipAll) return { ok: true, started: false, skipped: true };
  const blocks = languagePlan.available ? languagePlan.blocks : extractedBlocks;
  if (!blocks.length) return { ok: true, started: false, skipped: true };

  const profile = applyContentMode((await getCachedProfile(tabId, tab.url, target, extraction.evidence)) || previous.profile, extraction.evidence);
  if (!profile) return { ok: true, started: false };
  if (localTargetPage) profile.languageRoutingLocal = true;
  const notice = localTargetPage
    ? `新加载的外语片段已自动补译（${blocks.length} 段）。`
    : previousMode === 'feed'
      ? `滚动新加载的 ${blocks.length} 段内容已自动补译。`
      : `页面动态加载的 ${blocks.length} 段内容已自动补译。`;
  const job = {
    id: newJobId(),
    tabId,
    url: tab.url,
    target,
    controller: new AbortController(),
    startedAt: now(),
    incremental: true,
  };
  jobs.set(tabId, job);
  void runIncrementalJob(
    job, cfg, profile, target, blocks, extraction.feed || null, notice, languageDecision, previous.progress,
  );
  return { ok: true, started: true, state: snapshot(tabStates.get(tabId)) };
}

async function startTranslation(tabId) {
  const cfg = await loadConfig();
  if (!hasApiConfig(cfg)) {
    throw new LLMError('CONFIG_REQUIRED', '请先点击右上角设置，填写模型 Endpoint 与模型名。');
  }
  if (!cfg.outputEnabled) {
    throw new LLMError('OUTPUT_DISABLED', '网页翻译已关闭，请先在弹窗中开启“网页翻译”开关。');
  }
  const target = resolveTarget(cfg);
  if (target.isCustom && !target.name) {
    throw new LLMError('TARGET_INVALID', '请先填写自定义目标语言。');
  }
  const tab = await getTabFromId(tabId);
  if (!tab) throw new LLMError('TAB_MISSING', '找不到当前标签页。');
  const support = supportsUrl(tab.url);
  if (!support.supported) throw new LLMError('UNSUPPORTED_PAGE', support.reason);

  abortJob(tabId);
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'YY_RESTORE', reason: 'restart' });
  } catch (error) {
    throw friendlyTabError(error);
  }

  const job = {
    id: newJobId(),
    tabId,
    url: tab.url,
    target,
    controller: new AbortController(),
    startedAt: now(),
  };
  jobs.set(tabId, job);
  const previous = await ensureTabStateLoaded(tabId, tab.url);
  await updateTabState(tabId, {
    url: tab.url,
    status: 'analyzing',
    profile: null,
    target: serializeTarget(target),
    progress: { done: 0, total: 0, percent: 0 },
    error: null,
    notice: '',
    jobId: job.id,
    editorCount: previous.editorCount || 0,
    languageDecision: null,
    incremental: false,
    incrementalCount: 0,
  }, { content: true });
  void runJob(job);
  const state = tabStates.get(tabId);
  return { ok: true, state: snapshot(state) };
}

async function restoreTranslation(tabId) {
  abortJob(tabId);
  const tab = await getTabFromId(tabId);
  let restoredInPage = false;
  if (tab) {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'YY_RESTORE', reason: 'restore' });
      restoredInPage = true;
    } catch {
      // No content script (e.g. tab navigated); state below is still reset.
    }
  }
  const state = await ensureTabStateLoaded(tabId, tab?.url || '');
  await updateTabState(tabId, {
    status: 'idle',
    jobId: null,
    error: null,
    notice: restoredInPage ? '已还原原文。' : '',
    progress: emptyProgress(),
  });
  return { ok: true, state: snapshot(tabStates.get(tabId)) };
}

async function testConnection({ endpoint, model, apiKey }) {
  if (!endpoint || !String(endpoint).trim()) {
    throw new LLMError('ENDPOINT_INVALID', '请先填写 API Endpoint。');
  }
  if (!model || !String(model).trim()) {
    throw new LLMError('MODEL_MISSING', '请先填写模型名称。');
  }
  const normalized = normalizeEndpoint(endpoint);
  const started = now();
  const reply = await chatCompletion({
    endpoint: normalized,
    model,
    apiKey,
    messages: testMessages(),
    timeoutMs: 30_000,
    maxRetries: 0,
  });
  return {
    ok: true,
    latencyMs: now() - started,
    normalizedEndpoint: normalized,
    reply: String(reply.content || '').trim().slice(0, 80),
  };
}

async function saveConfig(patch) {
  const prev = await loadConfig();
  const rawPatch = patch && typeof patch === 'object' ? patch : {};
  const nextInput = { ...prev };
  const allowed = ['endpoint', 'model', 'apiKey', 'targetLanguage', 'customTarget', 'displayMode', 'outputEnabled', 'inputEnabled', 'autoTranslate', 'translationConcurrency'];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(rawPatch, key)) nextInput[key] = rawPatch[key];
  }
  if (typeof nextInput.endpoint === 'string' && nextInput.endpoint.trim()) {
    nextInput.endpoint = normalizeEndpoint(nextInput.endpoint);
  }
  const next = sanitizeConfig(nextInput);
  if (next.targetLanguage === '__custom__' && !next.customTarget) {
    throw new LLMError('TARGET_INVALID', '请填写要翻译成的自定义语言名称。');
  }
  await chrome.storage.local.set({ [CONFIG_KEY]: next });

  const targetChanged = targetIdentity(resolveTarget(prev)) !== targetIdentity(resolveTarget(next));
  const outputDisabled = prev.outputEnabled && !next.outputEnabled;
  const modelChanged = prev.endpoint !== next.endpoint || prev.model !== next.model;
  if (modelChanged) {
    profiles.clear();
    inputAnalysisTasks.clear();
    clearRecentProfiles();
  }
  if (targetChanged || outputDisabled) {
    await resetAllTabStates();
  }
  broadcastConfig(publicConfig(next), { targetChanged });
  return { ok: true, config: next, publicConfig: publicConfig(next) };
}

async function resetAllTabStates() {
  abortAllJobs();
  profiles.clear();
  inputAnalysisTasks.clear();
  clearRecentProfiles();
  const ids = new Set(tabStates.keys());
  try {
    const all = await chrome.storage.session.get(null);
    for (const key of Object.keys(all || {})) {
      if (key.startsWith(TAB_STATE_PREFIX)) {
        const id = Number(key.slice(TAB_STATE_PREFIX.length));
        if (Number.isFinite(id)) ids.add(id);
      }
    }
  } catch {
    // ignore
  }
  for (const tabId of ids) {
    const prev = tabStates.get(tabId) || await ensureTabStateLoaded(tabId);
    const next = { ...emptyState(prev.url || ''), editorCount: prev.editorCount || 0 };
    tabStates.set(tabId, next);
    void persistState(tabId, next);
    updateBadge(tabId, next);
    broadcastState(tabId, next);
  }
}

function broadcastConfig(configPublic, extra = {}) {
  chrome.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
      if (!tab?.id) continue;
      chrome.tabs.sendMessage(tab.id, { type: 'YY_CONFIG_CHANGED', config: configPublic, ...extra }).catch(() => {});
    }
  }).catch(() => {});
}

async function translateInput(msg, sender) {
  const tabId = sender.tab?.id;
  if (!tabId) throw new LLMError('TAB_MISSING', '找不到评论所在标签页。');
  const text = typeof msg.text === 'string' ? msg.text : '';
  if (!text.trim()) throw new LLMError('EMPTY_INPUT', '请输入要回译的评论草稿。');
  if (text.length > 8000) throw new LLMError('INPUT_TOO_LONG', '单次回译最多支持 8000 个字符，请分段输入。');
  const cfg = await loadConfig();
  if (!cfg.inputEnabled) throw new LLMError('INPUT_DISABLED', '评论回译已在弹窗中关闭。');
  if (!hasApiConfig(cfg)) throw new LLMError('CONFIG_REQUIRED', '请先配置模型 Endpoint 与模型名。');
  const target = resolveTarget(cfg);
  if (target.isCustom && !target.name) throw new LLMError('TARGET_INVALID', '请先填写自定义目标语言。');
  const url = sender.tab.url || msg.evidence?.url || '';
  if (!msg.evidence || typeof msg.evidence !== 'object') {
    throw new LLMError('EVIDENCE_MISSING', '无法读取页面语境，暂时不能回译。');
  }
  const { profile, fromCache } = await getInputProfile(tabId, url, target, msg.evidence);
  const source = profile.sourceLanguage || {};
  if (!source.code || source.code === 'und') {
    throw new LLMError('UNKNOWN_SOURCE_LANGUAGE', '未能确定页面源语言，暂时无法回译；请先尝试翻译整页以完成页面研判。');
  }
  if (!fromCache) {
    const currentCfg = await loadConfig();
    if (targetIdentity(resolveTarget(currentCfg)) === targetIdentity(target)) {
      const state = await ensureTabStateLoaded(tabId, url);
      if (state.url === url && !state.profile) {
        await updateTabState(tabId, { profile, target: serializeTarget(target) });
      }
    }
  }
  const messages = buildCommentMessages(profile, source, text);
  let result = null;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { content } = await chatCompletion({
      endpoint: cfg.endpoint,
      model: cfg.model,
      apiKey: cfg.apiKey,
      messages,
      timeoutMs: 90_000,
      maxRetries: 2,
    });
    try {
      result = parseCommentResponse(content);
      break;
    } catch (error) {
      if (isParseFailure(error) && attempt === 0) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  if (!result) throw lastError || new ResponseParseError('评论回译结果无法解析。');
  const targetLabel = source.nameZh || source.name || source.code;
  return {
    ok: true,
    translation: result.translation,
    alreadyTarget: !!result.alreadyTarget,
    detectedLanguage: result.detectedLanguage || '',
    sourceLanguage: source,
    targetLabel,
    targetPromptName: targetPromptName({ code: source.code, name: targetLabel, english: source.name || '', isCustom: false }),
  };
}

async function getPopupState(msg) {
  let tab = null;
  if (msg?.tabId !== undefined && msg?.tabId !== null) {
    tab = await getTabFromId(msg.tabId);
  } else {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs[0] || null;
  }
  const cfg = await loadConfig();
  if (!tab) {
    return { ok: true, tab: null, state: null, config: publicConfig(cfg) };
  }
  const support = supportsUrl(tab.url);
  const state = support.supported
    ? await ensureTabStateLoaded(tab.id, tab.url || '')
    : emptyState(tab.url || '');
  return {
    ok: true,
    tab: {
      id: tab.id,
      url: tab.url || '',
      title: tab.title || '',
      favIconUrl: tab.favIconUrl || '',
      supported: support.supported,
      reason: support.reason,
      status: tab.status || '',
    },
    state: snapshot(state),
    config: publicConfig(cfg),
  };
}

async function handleMessage(msg, sender) {
  switch (msg.type) {
    case 'YY_CONTENT_READY': {
      const tabId = sender.tab?.id;
      const url = sender.tab?.url || msg.url || '';
      if (!tabId) return { ok: false, error: errorInfo(new LLMError('TAB_MISSING', '找不到标签页。')) };
      abortJob(tabId);
      profiles.delete(tabId);
      inputAnalysisTasks.delete(`${tabId}|${url}|${targetIdentity(resolveTarget(await loadConfig()))}`);
      await updateTabState(tabId, {
        url,
        status: 'idle',
        profile: null,
        target: null,
        progress: emptyProgress(),
        error: null,
        notice: '',
        jobId: null,
        editorCount: 0,
        discourseSite: msg.discourseSite === true,
      });
      return { ok: true, config: publicConfig(await loadConfig()) };
    }
    case 'YY_REPORT_EDITORS': {
      const tabId = sender.tab?.id;
      if (!tabId) return { ok: false };
      if (!tabStates.has(tabId)) await ensureTabStateLoaded(tabId, sender.tab?.url || '');
      const count = Math.max(0, Math.min(50, Number(msg.count) || 0));
      await updateTabState(tabId, { editorCount: count });
      return { ok: true };
    }
    case 'YY_GET_POPUP_STATE':
      return await getPopupState(msg);
    case 'YY_JOB_HEARTBEAT': {
      // Content script keeps the MV3 worker alive while a long model call is
      // pending. If the worker was nevertheless restarted, report INTERRUPTED
      // immediately instead of leaving the page spinning forever.
      const tabId = sender.tab?.id;
      if (!tabId) return { ok: false };
      let state = await ensureTabStateLoaded(tabId, sender.tab?.url || '');
      if ((state.status === 'analyzing' || state.status === 'translating') && !jobs.has(tabId)) {
        state = await updateTabState(tabId, {
          status: 'error',
          jobId: null,
          error: { code: 'INTERRUPTED', message: '浏览器中断了后台翻译任务，请点击重试。' },
          notice: '',
        });
      }
      return { ok: true, state: snapshot(state) };
    }
    case 'YY_TRANSLATE_MORE': {
      const tabId = sender.tab?.id;
      if (!tabId) return { ok: false, started: false };
      return await startIncrementalTranslation(tabId);
    }
    case 'YY_START_TRANSLATION': {
      const tabId = Number(msg.tabId) || sender.tab?.id;
      if (!tabId) throw new LLMError('TAB_MISSING', '找不到当前标签页。');
      return await startTranslation(tabId);
    }
    case 'YY_STOP_TRANSLATION': {
      const tabId = Number(msg.tabId) || sender.tab?.id;
      if (!tabId) throw new LLMError('TAB_MISSING', '找不到当前标签页。');
      return await restoreTranslation(tabId);
    }
    case 'YY_RESTORE': {
      const tabId = Number(msg.tabId) || sender.tab?.id;
      if (!tabId) throw new LLMError('TAB_MISSING', '找不到当前标签页。');
      return await restoreTranslation(tabId);
    }
    case 'YY_SAVE_CONFIG':
      return await saveConfig(msg.patch || {});
    case 'YY_TEST_CONNECTION':
      return await testConnection({
        endpoint: msg.endpoint,
        model: msg.model,
        apiKey: typeof msg.apiKey === 'string' ? msg.apiKey : '',
      });
    case 'YY_TRANSLATE_INPUT':
      return await translateInput(msg, sender);
    default:
      return { ok: false, error: { code: 'UNKNOWN_MESSAGE', message: `未知消息：${msg.type}` } };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('YY_')) return false;
  // Broadcast/push messages are for popup/content listeners, not commands.
  if (msg.type === 'YY_TAB_STATE' || msg.type === 'YY_JOB_UPDATE' || msg.type === 'YY_CONFIG_CHANGED') return false;
  handleMessage(msg, sender)
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: errorInfo(error) }));
  return true;
});

function documentUrlKey(value, discourseSite = false) {
  try {
    const url = new URL(value);
    url.hash = '';
    if (discourseSite) {
      const match = url.pathname.match(/^(.*\/t\/[^/]+\/\d+)(?:\/\d+)?\/?$/i);
      if (match) url.pathname = match[1];
    }
    return url.toString();
  } catch {
    return String(value || '');
  }
}

async function handleTabUpdated(tabId, changeInfo) {
  if (!changeInfo.url && changeInfo.status !== 'loading') return;
  // The MV3 worker may have been suspended since the page was translated.
  // Load the persisted tab state before deciding whether this is a new page.
  let previous = tabStates.get(tabId);
  if (!previous && changeInfo.url) previous = await ensureTabStateLoaded(tabId, changeInfo.url);
  const current = tabStates.get(tabId) || previous;
  // Chrome may report status: "loading" alongside a history.replaceState URL
  // change. In that case the document is still alive; content.js compares the
  // same canonical key and keeps the translations. A real reload will send a
  // fresh YY_CONTENT_READY and reset the state from there.
  if (changeInfo.url && current?.url && documentUrlKey(current.url, current.discourseSite)
    === documentUrlKey(changeInfo.url, current.discourseSite)) return;
  abortJob(tabId);
  profiles.delete(tabId);
  tabStates.delete(tabId);
  void clearPersistedState(tabId);
  updateBadge(tabId, emptyState(changeInfo.url || ''));
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  void handleTabUpdated(tabId, changeInfo);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  abortJob(tabId);
  profiles.delete(tabId);
  tabStates.delete(tabId);
  void clearPersistedState(tabId);
});

chrome.runtime.onInstalled.addListener(() => {
  // Nothing heavy on install. The popup's first-run empty state guides setup.
});
