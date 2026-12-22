import { TARGET_LANGUAGES, resolveTarget } from './lib/languages.js';
import { CONFIG_KEY, DEFAULT_CONFIG, PRESETS, sanitizeConfig } from './lib/config.js';

const $ = (id) => document.getElementById(id);

const ICONS = {
  sparkles: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.4l-1.9-5.6-5.6-1.9L10.1 9 12 3.5Z"></path><path d="M19 16.5v3"></path><path d="M17.5 18h3"></path><path d="M5 4.5v2"></path><path d="M4 5.5h2"></path></svg>',
  stop: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"></rect></svg>',
  undo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7 4.5 11.5 9 16"></path><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"></path></svg>',
  retry: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.3"></path><path d="M20 4v7h-7"></path></svg>',
  spinner: '<svg class="spin" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.34-5.66" opacity=".95"></path></svg>',
  off: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v9"></path><path d="M6.3 6.3a8 8 0 1 0 11.4 0"></path></svg>',
  notice: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 10.5v5"></path><path d="M12 7.6h.01"></path></svg>',
  compass: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"></circle><path d="m15.2 8.8-1.8 4.6-4.6 1.8 1.8-4.6 4.6-1.8Z"></path></svg>',
};

let activeTabId = null;
let popupData = null; // { tab, state, config(public) }
let fullConfig = sanitizeConfig(DEFAULT_CONFIG);
let view = 'main';
let refreshing = false;
let busyAction = false;
let configSaving = false;
let actionError = '';
let actionErrorTimer = null;
let pendingTarget = null; // local custom-language edit { targetLanguage, customTarget }
let briefOpen = false;
let lastBriefHtml = null;
let lastNoticeHtml = null;
let lastFaviconKey = null;
let settingsDirty = false;
let testInFlight = false;
let saveInFlight = false;
let settingsMessage = null; // { kind, text }

const el = {
  app: $('app'),
  mainView: $('mainView'),
  settingsView: $('settingsView'),
  onboarding: $('onboarding'),
  unsupportedCard: $('unsupportedCard'),
  unsupportedReason: $('unsupportedReason'),
  mainContent: $('mainContent'),
  onboardingSetupBtn: $('onboardingSetupBtn'),
  openSettingsBtn: $('openSettingsBtn'),
  modelPill: $('modelPill'),
  pageFavicon: $('pageFavicon'),
  pageFaviconImg: $('pageFaviconImg'),
  pageFaviconFallback: $('pageFaviconFallback'),
  pageTitle: $('pageTitle'),
  pageSub: $('pageSub'),
  outputSwitch: $('outputSwitch'),
  inputSwitch: $('inputSwitch'),
  outputDesc: $('outputDesc'),
  inputDesc: $('inputDesc'),
  targetSelect: $('targetSelect'),
  targetNote: $('targetNote'),
  customTargetRow: $('customTargetRow'),
  customTargetInput: $('customTargetInput'),
  modeBilingual: $('modeBilingual'),
  modeTranslation: $('modeTranslation'),
  modeNote: $('modeNote'),
  primaryBtn: $('primaryBtn'),
  primaryIcon: $('primaryIcon'),
  primaryLabel: $('primaryLabel'),
  retryBtn: $('retryBtn'),
  noticeBox: $('noticeBox'),
  briefCard: $('briefCard'),
  // settings
  backToMainBtn: $('backToMainBtn'),
  dirtyBadge: $('dirtyBadge'),
  endpointInput: $('endpointInput'),
  modelInput: $('modelInput'),
  apiKeyInput: $('apiKeyInput'),
  toggleKeyBtn: $('toggleKeyBtn'),
  httpWarning: $('httpWarning'),
  autoTranslateSwitch: $('autoTranslateSwitch'),
  concurrencyInput: $('concurrencyInput'),
  presetChips: [...document.querySelectorAll('[data-preset]')],
  discardChangesBtn: $('discardChangesBtn'),
  settingsMessage: $('settingsMessage'),
  testConnectionBtn: $('testConnectionBtn'),
  testLabel: $('testLabel'),
  saveSettingsBtn: $('saveSettingsBtn'),
  saveLabel: $('saveLabel'),
};

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function clampConcurrency(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 4;
  return Math.max(1, Math.min(8, Math.round(n)));
}

function sendMessage(message) {
  return chrome.runtime.sendMessage(message).catch((error) => ({
    ok: false,
    error: { code: 'POPUP_MESSAGE_FAILED', message: String(error?.message || '无法连接扩展后台，请重新打开弹窗再试。') },
  }));
}

function pickPublicConfig(config) {
  return {
    targetLanguage: config.targetLanguage,
    customTarget: config.customTarget,
    displayMode: config.displayMode,
    outputEnabled: config.outputEnabled,
    inputEnabled: config.inputEnabled,
    autoTranslate: config.autoTranslate,
  };
}

function mergePublicIntoFull(publicCfg) {
  if (!publicCfg) return;
  for (const key of ['targetLanguage', 'customTarget', 'displayMode', 'outputEnabled', 'inputEnabled', 'autoTranslate']) {
    if (Object.prototype.hasOwnProperty.call(publicCfg, key)) fullConfig[key] = publicCfg[key];
  }
}

async function loadFullConfig() {
  try {
    const stored = await chrome.storage.local.get(CONFIG_KEY);
    fullConfig = sanitizeConfig(stored[CONFIG_KEY] || DEFAULT_CONFIG);
  } catch {
    fullConfig = sanitizeConfig(DEFAULT_CONFIG);
  }
}

async function refreshState() {
  if (refreshing) return;
  refreshing = true;
  try {
    const message = { type: 'YY_GET_POPUP_STATE' };
    if (activeTabId !== null && activeTabId !== undefined) message.tabId = activeTabId;
    const res = await sendMessage(message);
    if (!res?.ok) {
      if (!popupData) {
        actionError = res?.error?.message || '无法读取当前页面状态。';
        renderMain();
      }
      return;
    }
    popupData = res;
    if (res.tab?.id !== undefined) activeTabId = res.tab.id;
    if (res.config) mergePublicIntoFull(res.config);
    if (view === 'main') renderMain();
  } finally {
    refreshing = false;
  }
}

// ---------------------------------------------------------------------------
// Main view rendering
// ---------------------------------------------------------------------------

function currentConfig() {
  return popupData?.config || {
    configured: false,
    targetLanguage: fullConfig.targetLanguage,
    customTarget: fullConfig.customTarget,
    displayMode: fullConfig.displayMode,
    outputEnabled: fullConfig.outputEnabled,
    inputEnabled: fullConfig.inputEnabled,
    autoTranslate: fullConfig.autoTranslate,
  };
}

function effectiveTarget() {
  if (pendingTarget) return pendingTarget;
  const cfg = currentConfig();
  return { targetLanguage: cfg.targetLanguage, customTarget: cfg.customTarget };
}

function targetDisplay(t) {
  const resolved = resolveTarget(t);
  return resolved?.name || (t.targetLanguage === '__custom__' ? '自定义语言' : t.targetLanguage);
}

function hostOfUrl(raw) {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function setSwitch(button, on) {
  button.setAttribute('aria-checked', on ? 'true' : 'false');
}

function getActionState() {
  const cfg = currentConfig();
  const state = popupData?.state || { status: 'idle', progress: {}, profile: null };
  const status = state.status || 'idle';
  const working = status === 'analyzing' || status === 'translating';
  return { cfg, state, status, working };
}

function renderMain() {
  el.mainView.hidden = false;
  el.settingsView.hidden = true;
  el.app.dataset.view = 'main';
  const data = popupData;
  const cfg = currentConfig();
  const configured = !!cfg.configured;
  const tab = data?.tab || null;
  const supported = !!tab?.supported;

  el.onboarding.hidden = configured;
  el.unsupportedCard.hidden = !(configured && !supported);
  el.mainContent.hidden = !(configured && supported);

  if (configured && cfg.model) {
    el.modelPill.hidden = false;
    el.modelPill.textContent = cfg.model;
    el.modelPill.title = `当前模型：${cfg.model}${cfg.endpointHost ? ` @ ${cfg.endpointHost}` : ''}`;
  } else {
    el.modelPill.hidden = true;
  }

  if (!configured) return;
  if (!supported) {
    el.unsupportedReason.textContent = tab?.reason || '请在普通的 http / https 网页上使用译域。';
    return;
  }

  const state = data.state || { status: 'idle', progress: {}, profile: null };
  const status = state.status || 'idle';
  const working = status === 'analyzing' || status === 'translating';

  // Page identity
  const host = hostOfUrl(tab.url);
  el.pageTitle.textContent = state.profile?.articleTitle || tab.title || '当前页面';
  el.pageSub.textContent = `${host || '当前页面'}${state.profile?.pageType ? ` · ${state.profile.pageType}` : ''}`;
  setFavicon(tab.favIconUrl, host);

  // Switches
  setSwitch(el.outputSwitch, cfg.outputEnabled);
  setSwitch(el.inputSwitch, cfg.inputEnabled);
  el.outputSwitch.setAttribute('aria-label', cfg.outputEnabled ? '网页翻译已开启，点击关闭' : '网页翻译已关闭，点击开启');
  el.inputSwitch.setAttribute('aria-label', cfg.inputEnabled ? '评论回译已开启，点击关闭' : '评论回译已关闭，点击开启');
  const targetName = targetDisplay(effectiveTarget());
  el.outputDesc.textContent = cfg.outputEnabled
    ? `按页面领域研判后译为${targetName}`
    : '已关闭 · 网页内容保持原样';
  const sourceLang = state.profile?.sourceLanguage?.nameZh || state.profile?.sourceLanguage?.name || '';
  if (!cfg.inputEnabled) {
    el.inputDesc.textContent = '已关闭 · 不处理评论输入框';
  } else {
    const editors = Number(state.editorCount) > 0
      ? ` · 已识别 ${state.editorCount} 个评论框`
      : '';
    el.inputDesc.textContent = `评论草稿自动回译为${sourceLang || '页面源语言'}${editors}`;
  }

  // Target language
  const target = effectiveTarget();
  const targetCode = target.targetLanguage === '__custom__' ? '__custom__' : (TARGET_LANGUAGES.some((l) => l.code === target.targetLanguage) ? target.targetLanguage : 'zh-CN');
  if (el.targetSelect.value !== targetCode) el.targetSelect.value = targetCode;
  const customOpen = targetCode === '__custom__';
  el.customTargetRow.hidden = !customOpen;
  if (customOpen && document.activeElement !== el.customTargetInput) {
    el.customTargetInput.value = target.customTarget || '';
  }
  el.targetNote.textContent = customOpen
    ? (String(target.customTarget || '').trim() ? '按 Enter 或离开输入框保存' : '请填写语言名称')
    : '';

  // Display mode
  const mode = cfg.displayMode === 'translation' ? 'translation' : 'bilingual';
  el.modeBilingual.setAttribute('aria-checked', mode === 'bilingual' ? 'true' : 'false');
  el.modeTranslation.setAttribute('aria-checked', mode === 'translation' ? 'true' : 'false');
  el.modeNote.textContent = mode === 'bilingual' ? '原文与译文同时可见' : '仅显示译文，随时可还原';

  // Primary action
  el.primaryBtn.dataset.kind = 'disabled';
  el.primaryBtn.disabled = false;
  let icon = 'sparkles';
  let label = '翻译此页';
  let kind = 'primary';
  if (!cfg.outputEnabled) {
    icon = 'off';
    label = '网页翻译已关闭';
    kind = 'disabled';
    el.primaryBtn.disabled = true;
  } else if (busyAction) {
    icon = 'spinner';
    label = '请稍候…';
    kind = 'busy';
    el.primaryBtn.disabled = true;
  } else if (working) {
    icon = 'stop';
    label = status === 'analyzing' ? '停止研判' : '停止翻译';
    kind = 'stop';
  } else if (status === 'done') {
    icon = 'undo';
    label = '还原原文';
    kind = 'restore';
  } else if (status === 'error') {
    icon = 'retry';
    label = '重试翻译';
    kind = 'retry';
  } else if (status === 'skipped') {
    icon = 'sparkles';
    label = '重新检测';
    kind = 'start';
  } else {
    icon = 'sparkles';
    label = '翻译此页';
    kind = 'start';
  }
  el.primaryBtn.dataset.kind = kind;
  el.primaryBtn.dataset.action = kind === 'stop' ? 'stop' : kind === 'restore' ? 'restore' : (kind === 'disabled' || kind === 'busy') ? 'none' : 'start';
  el.primaryBtn.classList.toggle('is-stop', kind === 'stop');
  el.primaryBtn.classList.toggle('is-retry', kind === 'retry');
  el.primaryBtn.classList.toggle('is-restore', kind === 'restore');
  el.primaryIcon.innerHTML = ICONS[icon] || ICONS.sparkles;
  el.primaryLabel.textContent = label;
  const showRetry = status === 'done' && cfg.outputEnabled;
  el.retryBtn.hidden = !showRetry;
  el.retryBtn.disabled = busyAction;

  renderNotice(state);
  renderBrief(state, cfg);
  el.app.dataset.status = status;
}

function setFavicon(url, host) {
  const key = `${url || ''}|${host || ''}`;
  if (key === lastFaviconKey) return;
  lastFaviconKey = key;
  const hostText = String(host || '').trim();
  const fallback = (!hostText || /^[\d.:\-[\]]+$/.test(hostText))
    ? '译'
    : (hostText.charAt(0).toUpperCase() || '译');
  el.pageFaviconFallback.textContent = fallback;
  el.pageFaviconFallback.hidden = false;
  el.pageFaviconImg.hidden = true;
  el.pageFaviconImg.onload = () => {
    el.pageFaviconImg.hidden = false;
    el.pageFaviconFallback.hidden = true;
  };
  el.pageFaviconImg.onerror = () => {
    el.pageFaviconImg.hidden = true;
    el.pageFaviconFallback.hidden = false;
  };
  if (url && /^(https?:|data:image\/)/i.test(url)) {
    el.pageFaviconImg.src = url;
  } else {
    el.pageFaviconImg.removeAttribute('src');
  }
}

function buildNotice(state, status) {
  const cfg = currentConfig();
  if (actionError) {
    return { kind: 'error', title: '操作没有完成', message: actionError };
  }
  if (status === 'error') {
    if (state.error?.code === 'INTERRUPTED') {
      return { kind: 'error', title: '翻译已中断', message: state.error.message || '请重新点击翻译。' };
    }
    const partial = state.progress?.done > 0
      ? ` 已保留 ${state.progress.done}/${state.progress.total || 0} 段译文；重试会从页面原文重新开始。`
      : '';
    return { kind: 'error', title: '翻译未完成', message: `${state.error?.message || '请稍后重试。'}${partial}` };
  }
  if (state.notice) {
    let title = '提示';
    if (state.notice === '已还原原文。') title = '已还原原文';
    else if (status === 'skipped') title = '无需翻译';
    else if (state.profile?.heuristic) title = '本地规则画像';
    else if (cfg.displayMode === 'bilingual' && status === 'done') title = '提示';
    return { kind: state.profile?.heuristic && status !== 'skipped' ? 'warn' : 'info', title, message: state.notice };
  }
  return null;
}

function renderNotice(state) {
  const status = state.status || 'idle';
  const notice = buildNotice(state, status);
  if (!notice) {
    el.noticeBox.hidden = true;
    el.noticeBox.innerHTML = '';
    lastNoticeHtml = '';
    el.noticeBox.setAttribute('role', 'status');
    return;
  }
  const html = `<span class="notice-icon">${ICONS.notice}</span><div class="notice-copy"><strong>${escapeHtml(notice.title)}</strong><br>${escapeHtml(notice.message)}</div>`;
  if (html !== lastNoticeHtml) {
    el.noticeBox.className = `notice is-${notice.kind}`;
    el.noticeBox.innerHTML = html;
    el.noticeBox.hidden = false;
    lastNoticeHtml = html;
  }
  el.noticeBox.setAttribute('role', notice.kind === 'error' ? 'alert' : 'status');
}

function renderBrief(state, cfg) {
  const status = state?.status || 'idle';
  const profile = state?.profile || null;
  el.briefCard.dataset.status = status;
  el.briefCard.dataset.hasProfile = profile ? 'true' : 'false';
  let html = '';
  if (!profile) {
    if (status === 'analyzing' || status === 'translating') {
      html = `
        <div class="brief-head">
          <span class="eyebrow">译前研判</span>
          <span class="brief-state is-loading"><i class="mini-spin"></i>研判中</span>
        </div>
        <div class="skeleton" style="width:46%;height:19px;margin-top:12px"></div>
        <div class="skeleton" style="width:82%;height:10px;margin-top:8px"></div>
        <div class="skeleton" style="width:64%;height:10px"></div>
        <p class="brief-loading-note">正在识别页面来源、主题领域、文章标题与文体，再为模型生成专属翻译指令…</p>`;
    } else if (status === 'skipped') {
      const targetName = state.target?.name || targetDisplay(effectiveTarget());
      const local = state.languageDecision?.local === true;
      const note = state.notice || `页面内容已是${targetName}，无需翻译。`;
      html = `
        <div class="brief-head">
          <span class="eyebrow">译前研判</span>
          <span class="brief-state is-muted">${local ? '本地判定' : '无需翻译'}</span>
        </div>
        <div class="brief-empty">
          <div class="brief-empty-icon">${ICONS.compass}</div>
          <div class="brief-empty-copy">
            <strong>页面已是${escapeHtml(targetName)}</strong>
            <p>${escapeHtml(note)}</p>
          </div>
        </div>`;
    } else if (status === 'error') {
      html = `
        <div class="brief-head">
          <span class="eyebrow">译前研判</span>
          <span class="brief-state is-muted">待研判</span>
        </div>
        <div class="brief-empty">
          <div class="brief-empty-icon">${ICONS.compass}</div>
          <div class="brief-empty-copy">
            <strong>尚未建立页面画像</strong>
            <p>重试后，译域会先完成来源、主题与领域的研判，再开始翻译。</p>
          </div>
        </div>`;
    } else {
      html = `
        <div class="brief-head">
          <span class="eyebrow">译前研判</span>
          <span class="brief-state is-muted">待开始</span>
        </div>
        <div class="brief-empty">
          <div class="brief-empty-icon">${ICONS.compass}</div>
          <div class="brief-empty-copy">
            <strong>翻译前，先读懂页面</strong>
            <p>识别内容来源、知识领域、文章标题与文体，再把专属翻译指令交给模型。</p>
            <div class="brief-pills">
              <span class="brief-pill">来源研判</span>
              <span class="brief-pill">领域术语</span>
              <span class="brief-pill">文体策略</span>
              <span class="brief-pill">双语对照</span>
            </div>
          </div>
        </div>`;
    }
  } else {
    const domain = profile.domain?.label || '通用';
    const path = profile.domain?.path || '';
    const pageType = profile.pageType || '网页';
    const feedMode = profile.contentMode === 'feed';
    const sourceLang = profile.sourceLanguage?.nameZh || profile.sourceLanguage?.name || '未知语言';
    const sourceCode = profile.sourceLanguage?.code || '';
    const targetName = state.target?.name || targetDisplay(effectiveTarget());
    let badge = '已研判';
    let badgeClass = '';
    if (profile.heuristic) {
      badge = '本地规则画像';
      badgeClass = ' is-warn';
    } else if (status === 'translating') {
      badge = `正在翻译 ${state.progress?.percent || 0}%`;
      badgeClass = ' is-loading';
    } else if (status === 'done') {
      badge = '已完成';
    } else if (status === 'skipped') {
      badge = '无需翻译';
      badgeClass = ' is-muted';
    } else if (status === 'error') {
      badge = '研判完成';
      badgeClass = ' is-warn';
    }
    const terms = Array.isArray(profile.terminology) ? profile.terminology : [];
    let termsHtml = '';
    if (terms.length) {
      termsHtml = `<p><strong>关键术语</strong></p><ul class="glossary-list">${terms.map((term) => `
        <li class="glossary-item">
          <span class="glossary-source">${escapeHtml(term.source || '')}</span>
          <span class="glossary-arrow">→</span>
          <span class="glossary-target">${escapeHtml(term.target || '')}</span>
          ${term.note ? `<span class="glossary-note">${escapeHtml(term.note)}</span>` : ''}
        </li>`).join('')}</ul>`;
    }
    const metaItem = (label, value) => `<li><b>${label}</b><span>${escapeHtml(value || '—')}</span></li>`;
    const progress = state.progress || {};
    const showProgress = status === 'translating';
    html = `
      <div class="brief-head">
        <span class="eyebrow">译前研判</span>
        <span class="brief-state${badgeClass}">${escapeHtml(badge)}</span>
      </div>
      <div class="brief-domain-row">
        <h3 class="brief-domain">${escapeHtml(domain)}</h3>
        ${feedMode
          ? '<span class="brief-type is-feed">信息流 · 按帖优化</span>'
          : `<span class="brief-type">${escapeHtml(pageType)}</span>`}
      </div>
      ${path && path !== domain ? `<p class="brief-path">${escapeHtml(path)}</p>` : ''}
      <p class="brief-title"><span class="brief-title-label">${feedMode ? '页面' : '文章'}</span>${escapeHtml(profile.articleTitle || '—')}</p>
      <div class="brief-facts">
        <div class="fact"><span>页面来源</span><strong>${escapeHtml(profile.origin?.siteName || '未能确定')}</strong></div>
        <div class="fact"><span>源语言 → 目标</span><strong>${escapeHtml(sourceLang)} → ${escapeHtml(targetName)}</strong></div>
      </div>
      <p class="brief-topic">${escapeHtml(profile.topic || '—')}</p>
      <details class="brief-more"${briefOpen ? ' open' : ''}>
        <summary>查看完整画像与翻译策略</summary>
        <div class="brief-more-body">
          <ul class="brief-meta-list">
            ${metaItem('发布者', profile.origin?.publisher)}
            ${metaItem('来源类型', profile.origin?.sourceType)}
            ${metaItem('来源依据', profile.origin?.evidence || '—')}
            ${metaItem('目标读者', profile.audience || '—')}
            ${metaItem('语域文风', profile.register || '—')}
            ${metaItem('源语言', `${sourceLang}${sourceCode ? ` (${sourceCode})` : ''}`)}
            ${metaItem('页面摘要', profile.summary || '—')}
          </ul>
          ${termsHtml}
          ${profile.translationStrategy ? `<div class="strategy-box"><b>翻译指令 · 领域策略</b>${escapeHtml(profile.translationStrategy)}</div>` : ''}
        </div>
      </details>
      ${showProgress ? `<div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Number(progress.percent) || 0}"><span style="width:${Math.max(2, Math.min(100, Number(progress.percent) || 0))}%"></span></div>` : ''}`;
  }
  if (html !== lastBriefHtml) {
    el.briefCard.innerHTML = html;
    lastBriefHtml = html;
  }
}

// ---------------------------------------------------------------------------
// Main actions
// ---------------------------------------------------------------------------

function setBusy(value) {
  busyAction = value;
  renderMain();
}

function clearActionError() {
  actionError = '';
  if (actionErrorTimer) {
    clearTimeout(actionErrorTimer);
    actionErrorTimer = null;
  }
}

function showActionError(message) {
  clearActionError();
  actionError = message || '操作失败，请稍后重试。';
  renderMain();
}

async function startTranslation() {
  if (busyAction) return;
  clearActionError();
  setBusy(true);
  try {
    const res = await sendMessage({ type: 'YY_START_TRANSLATION', tabId: activeTabId });
    if (!res?.ok) {
      showActionError(res?.error?.message || '无法开始翻译。');
      return;
    }
    if (popupData && res.state) popupData.state = res.state;
    await refreshState();
  } finally {
    busyAction = false;
    if (view === 'main') renderMain();
  }
}

async function stopTranslation() {
  if (busyAction) return;
  clearActionError();
  setBusy(true);
  try {
    const res = await sendMessage({ type: 'YY_STOP_TRANSLATION', tabId: activeTabId });
    if (!res?.ok) {
      showActionError(res?.error?.message || '停止翻译失败。');
      return;
    }
    if (popupData && res.state) popupData.state = res.state;
    await refreshState();
  } finally {
    busyAction = false;
    if (view === 'main') renderMain();
  }
}

async function restoreTranslation() {
  if (busyAction) return;
  clearActionError();
  setBusy(true);
  try {
    const res = await sendMessage({ type: 'YY_RESTORE', tabId: activeTabId });
    if (!res?.ok) {
      showActionError(res?.error?.message || '还原原文失败。');
      return;
    }
    if (popupData && res.state) popupData.state = res.state;
    await refreshState();
  } finally {
    busyAction = false;
    if (view === 'main') renderMain();
  }
}

async function saveConfigPatch(patch) {
  if (configSaving) return false;
  configSaving = true;
  try {
    const res = await sendMessage({ type: 'YY_SAVE_CONFIG', patch });
    if (!res?.ok) {
      showActionError(res?.error?.message || '保存设置失败。');
      return false;
    }
    fullConfig = sanitizeConfig({ ...fullConfig, ...res.config });
    if (popupData) popupData.config = res.publicConfig;
    await refreshState();
    return true;
  } finally {
    configSaving = false;
  }
}

async function onOutputSwitch() {
  if (configSaving) return;
  const cfg = currentConfig();
  clearActionError();
  const ok = await saveConfigPatch({ outputEnabled: !cfg.outputEnabled });
  if (ok) {
    el.outputSwitch.setAttribute('aria-checked', cfg.outputEnabled ? 'false' : 'true');
    await refreshState();
  }
}

async function onInputSwitch() {
  if (configSaving) return;
  const cfg = currentConfig();
  clearActionError();
  const ok = await saveConfigPatch({ inputEnabled: !cfg.inputEnabled });
  if (ok) {
    el.inputSwitch.setAttribute('aria-checked', cfg.inputEnabled ? 'false' : 'true');
    await refreshState();
  }
}

async function onTargetSelect() {
  if (configSaving) return;
  const value = el.targetSelect.value;
  clearActionError();
  const cfg = currentConfig();
  if (value === '__custom__') {
    pendingTarget = {
      targetLanguage: '__custom__',
      customTarget: pendingTarget?.customTarget || cfg.customTarget || '',
    };
    renderMain();
    if (el.customTargetRow.hidden === false) {
      try { el.customTargetInput.focus({ preventScroll: true }); } catch { el.customTargetInput.focus(); }
    }
    if (pendingTarget.customTarget.trim()) {
      const ok = await saveConfigPatch({ targetLanguage: '__custom__', customTarget: pendingTarget.customTarget.trim() });
      if (ok) pendingTarget = null;
      await refreshState();
    }
    return;
  }
  const hadPending = !!pendingTarget;
  pendingTarget = null;
  if (!hadPending && cfg.targetLanguage === value) return;
  const ok = await saveConfigPatch({ targetLanguage: value });
  if (!ok) renderMain();
  await refreshState();
}

async function onCustomTargetCommit() {
  if (configSaving) return;
  const value = el.customTargetInput.value.trim();
  if (!value) {
    el.targetNote.textContent = '请填写语言名称';
    showActionError('请填写要翻译成的自定义语言名称。');
    return;
  }
  clearActionError();
  pendingTarget = { targetLanguage: '__custom__', customTarget: value };
  const ok = await saveConfigPatch({ targetLanguage: '__custom__', customTarget: value });
  if (ok) pendingTarget = null;
  await refreshState();
}

async function onDisplayMode(mode) {
  if (configSaving) return;
  const cfg = currentConfig();
  if (cfg.displayMode === mode) return;
  clearActionError();
  const ok = await saveConfigPatch({ displayMode: mode });
  if (!ok) renderMain();
  await refreshState();
}

// ---------------------------------------------------------------------------
// Settings view
// ---------------------------------------------------------------------------

function getFormValues() {
  const concurrency = clampConcurrency(el.concurrencyInput.value);
  return {
    endpoint: el.endpointInput.value.trim(),
    model: el.modelInput.value.trim(),
    apiKey: el.apiKeyInput.value.trim(),
    autoTranslate: el.autoTranslateSwitch.getAttribute('aria-checked') === 'true',
    translationConcurrency: concurrency,
  };
}

function computeSettingsDirty() {
  const v = getFormValues();
  return v.endpoint !== (fullConfig.endpoint || '')
    || v.model !== (fullConfig.model || '')
    || v.apiKey !== (fullConfig.apiKey || '')
    || v.autoTranslate !== !!fullConfig.autoTranslate
    || v.translationConcurrency !== clampConcurrency(fullConfig.translationConcurrency);
}

function updateSettingsDirty() {
  settingsDirty = computeSettingsDirty();
  el.dirtyBadge.hidden = !settingsDirty;
  el.discardChangesBtn.hidden = !settingsDirty;
  updatePresetHighlight();
  updateHttpWarning();
}

function updatePresetHighlight() {
  const endpoint = el.endpointInput.value.trim().replace(/\/+$/, '');
  const model = el.modelInput.value.trim();
  for (const chip of el.presetChips) {
    const preset = PRESETS.find((p) => p.id === chip.dataset.preset);
    const active = !!preset && preset.endpoint.replace(/\/+$/, '') === endpoint && preset.model === model;
    chip.classList.toggle('is-active', active);
  }
}

function updateHttpWarning() {
  const raw = el.endpointInput.value.trim();
  let show = false;
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) show = true;
  } catch {
    show = false;
  }
  el.httpWarning.hidden = !show;
}

function setSettingsMessage(kind, text) {
  settingsMessage = text ? { kind, text } : null;
  renderSettingsMessage();
}

function renderSettingsMessage() {
  if (!settingsMessage) {
    el.settingsMessage.hidden = true;
    el.settingsMessage.textContent = '';
    return;
  }
  el.settingsMessage.hidden = false;
  el.settingsMessage.className = 'settings-message'
    + (settingsMessage.kind === 'error' ? ' is-error' : settingsMessage.kind === 'loading' ? ' is-loading' : '');
  el.settingsMessage.textContent = settingsMessage.text;
}

function populateSettingsForm() {
  el.endpointInput.value = fullConfig.endpoint || '';
  el.modelInput.value = fullConfig.model || '';
  el.apiKeyInput.value = fullConfig.apiKey || '';
  el.apiKeyInput.type = 'password';
  el.toggleKeyBtn.textContent = '显示';
  el.toggleKeyBtn.setAttribute('aria-label', '显示 API Key');
  setSwitch(el.autoTranslateSwitch, !!fullConfig.autoTranslate);
  el.concurrencyInput.value = String(clampConcurrency(fullConfig.translationConcurrency));
  settingsMessage = null;
  renderSettingsMessage();
  updateSettingsDirty();
}

function openSettings() {
  view = 'settings';
  el.mainView.hidden = true;
  el.settingsView.hidden = false;
  el.app.dataset.view = 'settings';
  populateSettingsForm();
  el.app.scrollTo(0, 0);
}

function backToMain() {
  if (settingsDirty) {
    setSettingsMessage('error', '有未保存的修改。请先点击“保存设置”，或点击下方“放弃未保存的修改”。');
    try { el.settingsMessage.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
    return;
  }
  view = 'main';
  el.settingsView.hidden = true;
  el.mainView.hidden = false;
  el.app.dataset.view = 'main';
  el.app.scrollTo(0, 0);
  renderMain();
  refreshState();
}

function applyPreset(preset) {
  const before = el.endpointInput.value.trim();
  let beforeOrigin = '';
  try { beforeOrigin = new URL(before).origin; } catch { beforeOrigin = ''; }
  el.endpointInput.value = preset.endpoint;
  el.modelInput.value = preset.model;
  let afterOrigin = '';
  try { afterOrigin = new URL(preset.endpoint).origin; } catch { afterOrigin = ''; }
  if (el.apiKeyInput.value && beforeOrigin !== afterOrigin) {
    el.apiKeyInput.value = '';
    setSettingsMessage('info', '已切换服务端点，API Key 已清空，请填写新服务的密钥。');
  } else {
    setSettingsMessage(null, '');
  }
  updateSettingsDirty();
}

function setSettingsButtonBusy(which, busy) {
  if (which === 'test') {
    el.testConnectionBtn.disabled = busy || saveInFlight;
    el.testLabel.textContent = busy ? '测试中…' : '测试连接';
  } else {
    el.saveSettingsBtn.disabled = busy || testInFlight;
    el.saveLabel.textContent = busy ? '保存中…' : '保存设置';
    el.testConnectionBtn.disabled = busy || testInFlight;
  }
}

async function testConnection() {
  if (testInFlight || saveInFlight) return;
  const v = getFormValues();
  if (!v.endpoint) {
    setSettingsMessage('error', '请先填写 API Endpoint。');
    el.endpointInput.focus();
    return;
  }
  if (!v.model) {
    setSettingsMessage('error', '请先填写模型名称。');
    el.modelInput.focus();
    return;
  }
  testInFlight = true;
  setSettingsButtonBusy('test', true);
  setSettingsMessage('loading', '正在向你的模型端点发送一条极短的测试请求…');
  try {
    const res = await sendMessage({
      type: 'YY_TEST_CONNECTION',
      endpoint: v.endpoint,
      model: v.model,
      apiKey: v.apiKey,
    });
    if (res?.ok) {
      const latency = typeof res.latencyMs === 'number' ? `${res.latencyMs} ms` : '';
      const reply = res.reply ? ` · 模型回复：${res.reply}` : '';
      setSettingsMessage('success', `连接成功${latency ? ` · ${latency}` : ''}${reply}`);
    } else {
      setSettingsMessage('error', res?.error?.message || '连接失败，请检查 Endpoint、模型名与 API Key。');
    }
  } finally {
    testInFlight = false;
    setSettingsButtonBusy('test', false);
  }
}

async function saveSettings({ fromBack = false } = {}) {
  if (saveInFlight || testInFlight) return false;
  const v = getFormValues();
  if (!v.endpoint) {
    setSettingsMessage('error', '请先填写 API Endpoint。');
    el.endpointInput.focus();
    return false;
  }
  if (!v.model) {
    setSettingsMessage('error', '请先填写模型名称。');
    el.modelInput.focus();
    return false;
  }
  saveInFlight = true;
  setSettingsButtonBusy('save', true);
  setSettingsMessage('loading', '正在保存设置…');
  try {
    const res = await sendMessage({ type: 'YY_SAVE_CONFIG', patch: v });
    if (!res?.ok) {
      setSettingsMessage('error', res?.error?.message || '设置保存失败。');
      return false;
    }
    fullConfig = sanitizeConfig({ ...fullConfig, ...res.config });
    if (popupData) popupData.config = res.publicConfig;
    el.endpointInput.value = res.config.endpoint || v.endpoint;
    el.modelInput.value = res.config.model || v.model;
    el.apiKeyInput.value = res.config.apiKey || '';
    setSwitch(el.autoTranslateSwitch, !!res.config.autoTranslate);
    el.concurrencyInput.value = String(clampConcurrency(res.config.translationConcurrency));
    updateSettingsDirty();
    setSettingsMessage('success', '设置已保存。');
    await refreshState();
    if (fromBack) {
      view = 'main';
      el.settingsView.hidden = true;
      el.mainView.hidden = false;
      el.app.dataset.view = 'main';
      el.app.scrollTo(0, 0);
      renderMain();
    }
    return true;
  } finally {
    saveInFlight = false;
    setSettingsButtonBusy('save', false);
  }
}

// ---------------------------------------------------------------------------
// Static event bindings & boot
// ---------------------------------------------------------------------------

function bindEvents() {
  el.openSettingsBtn.addEventListener('click', openSettings);
  el.onboardingSetupBtn.addEventListener('click', openSettings);
  el.backToMainBtn.addEventListener('click', backToMain);
  el.discardChangesBtn.addEventListener('click', () => {
    populateSettingsForm();
    setSettingsMessage('info', '已放弃未保存的修改。');
  });
  el.saveSettingsBtn.addEventListener('click', () => saveSettings());
  el.testConnectionBtn.addEventListener('click', testConnection);

  el.outputSwitch.addEventListener('click', onOutputSwitch);
  el.inputSwitch.addEventListener('click', onInputSwitch);
  el.targetSelect.addEventListener('change', onTargetSelect);
  el.customTargetInput.addEventListener('input', () => {
    if (!pendingTarget || pendingTarget.targetLanguage !== '__custom__') {
      pendingTarget = { targetLanguage: '__custom__', customTarget: el.customTargetInput.value };
    } else {
      pendingTarget.customTarget = el.customTargetInput.value;
    }
    el.targetNote.textContent = el.customTargetInput.value.trim() ? '按 Enter 或离开输入框保存' : '请填写语言名称';
  });
  el.customTargetInput.addEventListener('change', onCustomTargetCommit);
  el.customTargetInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onCustomTargetCommit();
    }
  });
  el.modeBilingual.addEventListener('click', () => onDisplayMode('bilingual'));
  el.modeTranslation.addEventListener('click', () => onDisplayMode('translation'));
  el.primaryBtn.addEventListener('click', () => {
    if (busyAction || !currentConfig().outputEnabled) return;
    const status = popupData?.state?.status || 'idle';
    if (status === 'analyzing' || status === 'translating') stopTranslation();
    else if (status === 'done') restoreTranslation();
    else startTranslation();
  });
  el.retryBtn.addEventListener('click', startTranslation);

  el.briefCard.addEventListener('toggle', (event) => {
    if (event.target instanceof HTMLDetailsElement) briefOpen = event.target.open;
  }, true);

  // Settings form listeners
  for (const input of [el.endpointInput, el.modelInput, el.apiKeyInput, el.concurrencyInput]) {
    input.addEventListener('input', () => {
      if (settingsMessage && settingsMessage.kind !== 'loading') setSettingsMessage(null, '');
      updateSettingsDirty();
    });
  }
  el.toggleKeyBtn.addEventListener('click', () => {
    const reveal = el.apiKeyInput.type === 'password';
    el.apiKeyInput.type = reveal ? 'text' : 'password';
    el.toggleKeyBtn.textContent = reveal ? '隐藏' : '显示';
    el.toggleKeyBtn.setAttribute('aria-label', reveal ? '隐藏 API Key' : '显示 API Key');
  });
  el.autoTranslateSwitch.addEventListener('click', () => {
    const next = el.autoTranslateSwitch.getAttribute('aria-checked') !== 'true';
    setSwitch(el.autoTranslateSwitch, next);
    setSettingsMessage(null, '');
    updateSettingsDirty();
  });
  for (const chip of el.presetChips) {
    chip.addEventListener('click', () => {
      const preset = PRESETS.find((p) => p.id === chip.dataset.preset);
      if (preset) applyPreset(preset);
    });
  }
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && view === 'settings') {
      // Escape is a quick "back" only when there is nothing to lose.
      if (!settingsDirty) backToMain();
    }
  });
}

function buildTargetOptions() {
  for (const lang of TARGET_LANGUAGES) {
    const option = document.createElement('option');
    option.value = lang.code;
    option.textContent = lang.name;
    el.targetSelect.appendChild(option);
  }
  const custom = document.createElement('option');
  custom.value = '__custom__';
  custom.textContent = '自定义语言…';
  el.targetSelect.appendChild(custom);
}

async function boot() {
  buildTargetOptions();
  bindEvents();
  await loadFullConfig();
  const params = new URLSearchParams(location.search);
  if (params.has('tabId') && Number.isFinite(Number(params.get('tabId')))) {
    activeTabId = Number(params.get('tabId'));
  } else {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs[0]?.id !== undefined) activeTabId = tabs[0].id;
    } catch {
      activeTabId = null;
    }
  }
  await refreshState();
  setInterval(() => { refreshState(); }, 700);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'YY_TAB_STATE') return;
  if (activeTabId !== null && msg.tabId === activeTabId && popupData) {
    popupData.state = msg.state;
    if (view === 'main') renderMain();
  }
});

boot();
