(() => {
  if (globalThis.__YIYU_CONTENT_LOADED__) return;
  globalThis.__YIYU_CONTENT_LOADED__ = true;

  // ---------------------------------------------------------------------------
  // Constants & runtime state
  // ---------------------------------------------------------------------------

  const OVERLAY_ID = 'yiyu-overlay-root';
  const PAGE_STYLE_ID = 'yiyu-page-style';
  const MAX_EVIDENCE_TEXT = 10000;
  const MAX_BLOCKS = 800;
  const MAX_TOTAL_CHARS = 120000;
  const MAX_MORE_BLOCKS = 400;
  const MAX_MORE_CHARS = 60000;
  const SPLIT_AT = 2600;
  const COMMENT_DEBOUNCE_MS = 900;
  // A per-page nonce keeps our inline placeholders distinguishable from code
  // samples or prose that happen to talk about the marker syntax itself.
  const INLINE_TOKEN_PREFIX = `YY${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  const BLOCK_SELECTOR = [
    'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'figcaption',
    'caption', 'summary', 'dt', 'dd', 'td', 'th', 'div', 'section', 'article',
    'aside', 'header', 'footer', 'main', 'nav',
    '[role="paragraph"]', '[role="heading"]', '[role="listitem"]', '[role="cell"]',
    '[role="rowheader"]', '[role="blockquote"]', '[role="article"]', '[role="note"]',
  ].join(',');

  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DETAILS', 'DIALOG',
    'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2',
    'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
    'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL', 'MENU',
  ]);

  const TEXT_SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'VIDEO',
    'AUDIO', 'MAP', 'AREA', 'INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'OPTGROUP', 'BUTTON',
    'MATH',
  ]);

  const GENERIC_CONTAINER_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV']);

  const BOILERPLATE_BASE = [
    'nav', '[role="navigation"]', 'aside', '[role="complementary"]', 'footer',
    '[role="contentinfo"]', '[role="search"]', '[role="menu"]', '[role="menubar"]',
    '[role="tablist"]', '[aria-hidden="true"]', '[hidden]', '.advertisement',
    '.adsbygoogle', '[data-ad-slot]',
  ].join(',');

  const CANDIDATE_SKIP_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'button',
    'select', 'textarea', 'input', 'option', 'optgroup', 'pre', 'math', '[role="textbox"]',
    '[translate="no"]', '.notranslate', '.yy-translation', '[data-yy-translation]',
    '.yy-source', '[data-yy-source]',
    '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
  ].join(',');

  const FEED_CARD_SELECTOR = [
    'shreddit-post', 'shreddit-ad-post', 'article[data-testid="tweet"]', '[data-testid="tweet"]',
    'article[data-testid="post-container"]', '[data-testid="post-container"]',
    '[data-testid="feed-item"]', '[data-id^="urn:li:activity:"]', '.thing.link',
    '.feed-item', '.post-item', 'article', '[role="article"]',
  ].join(',');

  const FEED_BLOCK_SELECTOR = [
    BLOCK_SELECTOR, '[slot="title"]:not(a)', '[slot="text-body"]', '[slot="selftext"]',
    '[data-testid="tweetText"]', '[data-testid="post-title"]', '[data-testid="post-content"]', '.titleline',
  ].join(',');

  const FEED_EXTRA_SKIP_SELECTOR = [
    'time', '[data-testid="User-Name"]', '[data-testid="socialContext"]',
    '[data-testid="post-meta"]', '.post-meta', '.byline', '.meta',
    '[aria-label*="promoted" i]', '[data-promoted="true"]',
  ].join(',');

  const FEED_EVIDENCE_LIMIT = 10;
  const FEED_ACTION_RE = /(vote|upvote|downvote|comment|reply|share|repost|like|save|award|promot|sponsor|投票|点赞|评论|回复|分享|转发|收藏)/i;

  const OVERLAY_TEMPLATE = `
    <style>
      :host { all: initial; }
      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }
      button { font-family: inherit; }
      .toast-wrap {
        position: fixed; right: 22px; bottom: 22px; z-index: 2147483646;
        display: flex; flex-direction: column; align-items: flex-end; gap: 10px;
        pointer-events: none; max-width: calc(100vw - 24px);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI",
          "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif;
      }
      .toast {
        pointer-events: auto; width: 344px; max-width: calc(100vw - 24px);
        display: flex; align-items: flex-start; gap: 10px;
        padding: 12px 10px 12px 12px; border-radius: 15px;
        color: #F7F1E5; background: #152923;
        border: 1px solid rgba(255,255,255,.12);
        box-shadow: 0 18px 55px rgba(6, 22, 17, .3), 0 2px 6px rgba(6, 22, 17, .18);
        animation: yy-toast-in .24s cubic-bezier(.2,.8,.2,1) both;
      }
      @keyframes yy-toast-in {
        from { opacity: 0; transform: translateY(9px) scale(.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .toast-mark {
        flex: 0 0 auto; width: 29px; height: 29px; border-radius: 9px;
        display: grid; place-items: center; background: rgba(255,255,255,.09);
        color: #F2B880; font-size: 10px; font-weight: 800; letter-spacing: .03em;
      }
      .toast.loading .toast-mark { padding: 0; }
      .toast.loading .toast-mark::after {
        content: ""; width: 13px; height: 13px; border-radius: 999px;
        border: 2px solid rgba(245,240,230,.28); border-top-color: #F2B880;
        animation: yy-spin .85s linear infinite;
      }
      @keyframes yy-spin { to { transform: rotate(360deg); } }
      .toast.success .toast-mark { color: #8DE0C1; }
      .toast.error .toast-mark { color: #FFA68A; background: rgba(255,145,111,.13); }
      .toast-copy { flex: 1 1 auto; min-width: 0; }
      .toast-copy strong {
        display: block; margin-top: 1px; font-size: 13px; font-weight: 700;
        line-height: 1.25; color: #FBF6EC; letter-spacing: .01em;
      }
      .toast-copy p {
        margin: 4px 0 0; font-size: 11.5px; line-height: 1.5;
        color: rgba(244,240,229,.71); white-space: pre-wrap; overflow-wrap: anywhere;
      }
      .toast-close {
        flex: 0 0 auto; width: 24px; height: 24px; padding: 0; margin: -2px -2px 0 0;
        border: 0; border-radius: 7px; background: transparent; color: rgba(255,255,255,.52);
        font-size: 17px; line-height: 22px; cursor: pointer;
      }
      .toast-close:hover { color: #fff; background: rgba(255,255,255,.08); }
      .popover {
        position: fixed; z-index: 2147483645; width: 360px; max-width: calc(100vw - 24px);
        padding: 13px 14px 12px; border-radius: 17px;
        color: #1B2E29; background: #FCF9F3;
        border: 1px solid rgba(21, 55, 46, .13);
        box-shadow: 0 22px 65px rgba(11, 37, 30, .25), 0 1px 5px rgba(11, 37, 30, .09);
        pointer-events: auto; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI",
          "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif;
        animation: yy-pop-in .2s cubic-bezier(.2,.8,.2,1) both;
      }
      @keyframes yy-pop-in {
        from { opacity: 0; transform: translateY(5px) scale(.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .pop-head { display: flex; align-items: center; gap: 8px; min-height: 25px; }
      .pop-mark {
        width: 24px; height: 24px; flex: 0 0 auto; border-radius: 7px;
        display: grid; place-items: center; background: linear-gradient(145deg, #147E69, #0A5448);
        color: #FCF7EA; font-size: 12px; font-weight: 800; line-height: 1;
        box-shadow: inset 0 1px 0 rgba(255,255,255,.18);
      }
      .pop-title { font-size: 12px; font-weight: 800; letter-spacing: .06em; color: #253B35; }
      .pop-target {
        margin-left: auto; padding: 3px 8px; border-radius: 999px;
        background: #E7F2ED; color: #0D6B59; font-size: 10.5px; font-weight: 700;
        white-space: nowrap; max-width: 190px; overflow: hidden; text-overflow: ellipsis;
      }
      .icon-btn {
        width: 25px; height: 25px; flex: 0 0 auto; padding: 0; border: 0; border-radius: 7px;
        background: transparent; color: #7B8C86; font-size: 18px; line-height: 22px; cursor: pointer;
      }
      .icon-btn:hover { background: #EFEAE0; color: #243A34; }
      .pop-meta {
        margin: 8px 1px 0; font-size: 11.5px; line-height: 1.45; color: #73847E;
        min-height: 16px; overflow-wrap: anywhere;
      }
      .pop-meta b { color: #176D5D; font-weight: 700; }
      .pop-body { margin-top: 9px; }
      .result {
        max-height: 178px; overflow: auto; padding: 10px 11px; border-radius: 10px;
        background: #FFFFFF; border: 1px solid #EAE3D6; color: #233832;
        font-size: 13.5px; line-height: 1.66; white-space: pre-wrap; overflow-wrap: anywhere;
        overscroll-behavior: contain; scrollbar-width: thin;
      }
      .pop-loading {
        padding: 12px 11px; border-radius: 10px; background: #FFFFFF;
        border: 1px solid #EAE3D6; display: flex; align-items: center; gap: 10px;
        color: #526A63; font-size: 12px;
      }
      .pop-loading::before {
        content: ""; width: 14px; height: 14px; flex: 0 0 auto; border-radius: 999px;
        border: 2px solid #D9E7E1; border-top-color: #0F7C68; animation: yy-spin .8s linear infinite;
      }
      .pop-error {
        padding: 10px 11px; border-radius: 10px; background: #FBEEE8;
        border: 1px solid #F0D9CE; color: #8E422C; font-size: 12.5px; line-height: 1.55;
        white-space: pre-wrap; overflow-wrap: anywhere;
      }
      .pop-foot { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
      .pop-foot .spacer { flex: 1 1 auto; }
      .act {
        height: 30px; padding: 0 11px; border-radius: 8px; border: 1px solid transparent;
        font-size: 12px; font-weight: 650; letter-spacing: .01em; line-height: 28px;
        cursor: pointer; white-space: nowrap; transition: background .13s, border-color .13s, transform .13s;
      }
      .act:active { transform: translateY(1px); }
      .act.primary { color: #FFFDF8; background: #0F7C68; border-color: #0F7C68; }
      .act.primary:hover { background: #0B6958; border-color: #0B6958; }
      .act.ghost { color: #445B54; background: transparent; border-color: #DDD5C7; }
      .act.ghost:hover { background: #F2EDE3; }
      .act:disabled { opacity: .45; cursor: default; transform: none; }
      @media (prefers-reduced-motion: reduce) {
        .toast, .popover { animation: none; }
        .toast.loading .toast-mark::after, .pop-loading::before { animation-duration: 1.8s; }
      }
    </style>
    <div class="toast-wrap" id="yy-toast-wrap" aria-live="polite"></div>
    <div class="popover" id="yy-popover" role="dialog" aria-label="译域评论回译" hidden>
      <div class="pop-head">
        <span class="pop-mark" aria-hidden="true">译</span>
        <span class="pop-title">评论回译</span>
        <span class="pop-target" id="yy-pop-target"></span>
        <button class="icon-btn" id="yy-pop-close" type="button" aria-label="关闭评论回译">×</button>
      </div>
      <div class="pop-meta" id="yy-pop-meta"></div>
      <div class="pop-body">
        <div class="pop-loading" id="yy-pop-loading" hidden></div>
        <div class="result" id="yy-pop-text" hidden></div>
        <div class="pop-error" id="yy-pop-error" hidden></div>
      </div>
      <div class="pop-foot">
        <button class="act ghost" id="yy-pop-undo" type="button" hidden>撤回原稿</button>
        <button class="act ghost" id="yy-pop-copy" type="button" hidden>复制</button>
        <span class="spacer"></span>
        <button class="act ghost" id="yy-pop-dismiss" type="button" hidden>忽略</button>
        <button class="act primary" id="yy-pop-retry" type="button" hidden>重试</button>
        <button class="act primary" id="yy-pop-use" type="button" hidden>填入译文</button>
        <button class="act primary" id="yy-pop-send" type="button" hidden>确认发送</button>
      </div>
    </div>`;

  let runtimeConfig = {
    targetLanguage: 'zh-CN',
    customTarget: '',
    displayMode: 'bilingual',
    outputEnabled: true,
    inputEnabled: true,
    autoTranslate: false,
    configured: false,
    endpointHost: '',
    model: '',
  };

  let overlay = null;
  let toastAutoTimer = null;
  let evidenceCache = null;
  let pageProfile = null;
  let activeJobId = null;
  let latestJobState = null;
  let jobHeartbeatTimer = null;
  let heartbeatJobId = null;
  let analyzingTicker = null;
  let analyzingStartedAt = 0;
  let recordCounter = 0;
  let currentDisplayMode = 'bilingual';
  let processedElements = new WeakSet();
  let processedFeedCards = new WeakSet();
  let feedCardIds = new WeakMap();
  let feedCardIdSeq = 0;
  let feedLiveWatch = false;
  let feedObserver = null;
  let feedMoreTimer = null;
  let feedMoreBusy = false;
  let feedMoreDeferred = false;
  let liveWatchMode = '';
  let lastReportedEditorCount = -1;
  let discourseSiteCache = null;
  let lastPageKey = pageLocationKey();
  let helperListenersAttached = false;
  let pollTimer = null;

  /** baseId -> { baseId, el, partCount, breaks, links, literals, wholeLink, translations:Map, applied, wrapper, hostWrap, translationEl, originalNodes, flowHosts } */
  const blockRecords = new Map();

  // Input translation state (fully implemented in the input section below).
  let inputEditor = null;
  let inputSeq = 0;
  let inputTimer = null;
  let inputState = freshInputState();
  let programmaticEdit = false;

  // ---------------------------------------------------------------------------
  // Small DOM / text helpers
  // ---------------------------------------------------------------------------

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function normalizeWhitespace(text) {
    return String(text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  function isDiscourseSite() {
    if (discourseSiteCache !== null) return discourseSiteCache;
    try {
      const generator = document.querySelector('meta[name="generator"]')?.content || '';
      discourseSiteCache = /discourse/i.test(generator)
        || !!document.querySelector('meta[name="discourse_theme_id"], meta[name="discourse_current_homepage"]');
    } catch {
      discourseSiteCache = false;
    }
    return discourseSiteCache;
  }

  function pageLocationKey() {
    // Discourse topic pages rewrite the URL with the current post number as
    // the reader scrolls (e.g. /t/slug/2423567 -> /t/slug/2423567/13). That is
    // an in-page position update, not a navigation; otherwise every scroll
    // would restore all already-rendered translations.
    const pathname = isDiscourseSite()
      ? location.pathname.replace(/(\/t\/[^/]+\/\d+)(?:\/\d+)?\/?$/i, '$1')
      : location.pathname;
    return `${location.origin}${pathname}${location.search}`;
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden) return false;
    try {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      if (Number(style.opacity) === 0) return false;
    } catch {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function hasLetters(text) {
    return /\p{L}/u.test(text);
  }

  function isInBoilerplate(el, root) {
    try {
      if (el.closest(BOILERPLATE_BASE)) return true;
      if (root === document.body && el.closest('header,[role="banner"]')) return true;
    } catch {
      return false;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Overlay (Shadow DOM: page CSS cannot touch it, our CSS cannot leak out)
  // ---------------------------------------------------------------------------

  function ensureOverlay() {
    if (overlay) return overlay;
    const host = document.createElement('div');
    host.id = OVERLAY_ID;
    host.setAttribute('data-yiyu-ui', 'true');
    host.style.setProperty('all', 'initial', 'important');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('inset', '0', 'important');
    host.style.setProperty('width', '100vw', 'important');
    host.style.setProperty('height', '100vh', 'important');
    host.style.setProperty('z-index', '2147483647', 'important');
    host.style.setProperty('pointer-events', 'none', 'important');
    host.style.setProperty('display', 'block', 'important');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = OVERLAY_TEMPLATE;
    (document.documentElement || document.body).appendChild(host);
    overlay = {
      host,
      root,
      toastWrap: root.getElementById('yy-toast-wrap'),
      popover: root.getElementById('yy-popover'),
      popTarget: root.getElementById('yy-pop-target'),
      popMeta: root.getElementById('yy-pop-meta'),
      popLoading: root.getElementById('yy-pop-loading'),
      popText: root.getElementById('yy-pop-text'),
      popError: root.getElementById('yy-pop-error'),
      popUndo: root.getElementById('yy-pop-undo'),
      popCopy: root.getElementById('yy-pop-copy'),
      popDismiss: root.getElementById('yy-pop-dismiss'),
      popRetry: root.getElementById('yy-pop-retry'),
      popUse: root.getElementById('yy-pop-use'),
      popSend: root.getElementById('yy-pop-send'),
      popClose: root.getElementById('yy-pop-close'),
    };
    bindOverlayButtons();
    return overlay;
  }

  function isOverlayEvent(event) {
    if (!overlay) return false;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    return path.includes(overlay.host);
  }

  function hideToast() {
    if (toastAutoTimer) {
      clearTimeout(toastAutoTimer);
      toastAutoTimer = null;
    }
    if (overlay?.toastWrap) overlay.toastWrap.replaceChildren();
  }

  function showToast(kind, title, message, { loading = false, autoHide = 0 } = {}) {
    const ui = ensureOverlay();
    hideToast();
    const toast = document.createElement('div');
    toast.className = `toast ${kind}${loading ? ' loading' : ''}`;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    const mark = document.createElement('div');
    mark.className = 'toast-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = kind === 'success' ? '✓' : kind === 'error' ? '!' : kind === 'info' ? 'i' : '译';
    const copy = document.createElement('div');
    copy.className = 'toast-copy';
    const strong = document.createElement('strong');
    strong.textContent = title;
    const p = document.createElement('p');
    p.textContent = message || '';
    copy.append(strong, p);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', '关闭提示');
    close.textContent = '×';
    close.addEventListener('click', hideToast);
    toast.append(mark, copy, close);
    ui.toastWrap.appendChild(toast);
    if (autoHide > 0) {
      toastAutoTimer = setTimeout(hideToast, autoHide);
    }
  }

  function stopAnalyzingTicker() {
    if (analyzingTicker) {
      clearInterval(analyzingTicker);
      analyzingTicker = null;
    }
  }

  function stopJobHeartbeat() {
    stopAnalyzingTicker();
    if (jobHeartbeatTimer) {
      clearInterval(jobHeartbeatTimer);
      jobHeartbeatTimer = null;
    }
    heartbeatJobId = null;
  }

  function startAnalyzingTicker() {
    if (analyzingTicker) return;
    analyzingStartedAt = Date.now();
    analyzingTicker = setInterval(() => {
      if (!latestJobState || latestJobState.status !== 'analyzing') return;
      const p = overlay?.toastWrap?.querySelector('.toast.loading .toast-copy p');
      if (!p) return;
      const seconds = Math.max(1, Math.round((Date.now() - analyzingStartedAt) / 1000));
      p.textContent = `识别内容来源、主题领域与文章标题，再为模型下达翻译指令。\n已等待 ${seconds} 秒，模型仍在处理…`;
    }, 1000);
  }

  function startJobHeartbeat(jobId) {
    if (!jobId) return;
    if (jobHeartbeatTimer && heartbeatJobId === jobId) return;
    stopJobHeartbeat();
    heartbeatJobId = jobId;
    // MV3 service workers can be stopped while waiting for a long model
    // response. A lightweight extension message resets the idle timer, and if
    // the worker was already lost it returns an INTERRUPTED state so the page
    // no longer spins on "正在研判" forever.
    jobHeartbeatTimer = setInterval(async () => {
      const jobIdAtSend = heartbeatJobId;
      if (!jobIdAtSend) return;
      try {
        const res = await chrome.runtime.sendMessage({ type: 'YY_JOB_HEARTBEAT', jobId: jobIdAtSend });
        if (!heartbeatJobId || heartbeatJobId !== jobIdAtSend) return;
        const state = res?.state;
        if (!state) return;
        if (state.error?.code === 'INTERRUPTED' || state.jobId === jobIdAtSend) {
          if (state.status !== 'analyzing' && state.status !== 'translating') {
            handleJobUpdate(state);
          }
        }
      } catch {
        if (heartbeatJobId === jobIdAtSend) {
          stopJobHeartbeat();
          showToast('error', '翻译未完成', '浏览器中断了后台翻译任务，请刷新页面后重试。', { autoHide: 0 });
        }
      }
    }, 15_000);
  }

  // ---------------------------------------------------------------------------
  // Page-side CSS for bilingual/translation-only display
  // ---------------------------------------------------------------------------

  function injectPageStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    style.textContent = `
      .yy-translation {
        display: block !important;
        font: inherit !important;
        color: inherit !important;
        text-align: inherit !important;
        letter-spacing: inherit !important;
        text-transform: none !important;
        text-indent: 0 !important;
        white-space: normal !important;
        margin: 0.42em 0 0.18em !important;
        padding: 0.08em 0 0.08em 0.85em !important;
        border-left: 2px solid #1C9A81 !important;
        border-radius: 0 5px 5px 0 !important;
        background: linear-gradient(90deg, rgba(18,132,109,.075), rgba(18,132,109,0) 76%) !important;
        box-shadow: none !important;
        animation: yy-translation-in .22s ease-out both;
      }
      .yy-wrap {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
      }
      .yy-translation a[data-yy-link="true"] {
        display: inline !important;
        font: inherit !important;
        text-decoration: underline !important;
        text-decoration-thickness: .08em !important;
        text-underline-offset: .16em !important;
        cursor: pointer !important;
      }
      html[data-yy-display="translation"] .yy-source { display: none !important; }
      html[data-yy-display="translation"] .yy-translation {
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        border-radius: 0 !important;
        background: none !important;
        box-shadow: none !important;
      }
      @keyframes yy-translation-in {
        from { opacity: .25; }
        to { opacity: 1; }
      }
      @media (prefers-reduced-motion: reduce) {
        .yy-translation { animation: none !important; }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function applyDisplayMode(mode) {
    const value = mode === 'translation' ? 'translation' : 'bilingual';
    currentDisplayMode = value;
    document.documentElement.setAttribute('data-yy-display', value);
    for (const record of blockRecords.values()) applyRecordDisplayMode(record, value);
  }

  function applyRecordDisplayMode(record, mode) {
    if (!record?.wrapper) return;
    if (mode === 'translation') record.wrapper.style.setProperty('display', 'none', 'important');
    else record.wrapper.style.removeProperty('display');
  }

  // ---------------------------------------------------------------------------
  // Readable content root & translation blocks
  // ---------------------------------------------------------------------------

  function chooseContentRoot() {
    const measure = (el) => {
      if (!isVisible(el)) return null;
      const textLen = String(el.innerText || '').trim().length;
      if (textLen < 200) return null;
      return {
        el,
        len: textLen,
        score: textLen + Math.min(el.querySelectorAll('p').length, 40) * 55,
      };
    };
    const byScore = (a, b) => b.score - a.score;
    const articles = [...document.querySelectorAll('article, [itemprop="articleBody"]')]
      .map(measure).filter(Boolean).sort(byScore);
    const mains = [...document.querySelectorAll('main, [role="main"]')]
      .map(measure).filter(Boolean).sort(byScore);
    const bestArticle = articles[0] || null;
    const bestMain = mains[0] || null;
    if (bestMain) {
      // A Discourse topic is a stream of posts; the largest visible post is
      // not the whole page. Use main so every post in the stream is eligible.
      if (isDiscourseSite()) return bestMain.el;
      // Feed detection must run BEFORE focusing on one dominant <article>.
      // A large first post inside a feed can easily exceed 55% of main; focusing
      // on it would silently translate only that post.
      if (bestArticle) {
        const knownFeed = isKnownFeedLocation(detectFeedPlatform(location.hostname));
        const mainFeed = detectFeedContext(bestMain.el);
        let preferMainFeed = false;
        if (mainFeed) {
          if (knownFeed) {
            preferMainFeed = true;
          } else if (bestArticle.len >= bestMain.len * 0.55) {
            // Unknown host: only override a dominant article when it is clearly
            // part of a sibling card list (not a normal article + related links).
            const group = mainFeed.groups.find((g) => g.el === bestArticle.el);
            const parent = bestArticle.el.parentElement;
            const sharesParent = mainFeed.groups.some((g) => g.el !== bestArticle.el && (
              g.el.parentElement === parent
              || g.el.parentElement?.parentElement === parent
              || (parent?.parentElement && g.el.parentElement === parent.parentElement)
            ));
            preferMainFeed = !!(group && sharesParent);
          }
        }
        if (preferMainFeed) return bestMain.el;
        const otherBig = articles.filter((a) =>
          a.el !== bestArticle.el && bestMain.el.contains(a.el) && a.len >= Math.max(150, bestArticle.len * 0.3));
        if (otherBig.length) return bestMain.el;
        if (bestArticle.len >= bestMain.len * 0.55) return bestArticle.el;
        return bestMain.el;
      }
      return bestMain.el;
    }
    if (bestArticle) {
      // No <main>: still avoid selecting just one card on a multi-article feed.
      if (document.body && detectFeedContext(document.body)) return document.body;
      const otherBig = articles.slice(1).filter((a) => a.len >= Math.max(150, bestArticle.len * 0.3));
      if (otherBig.length) return document.body || bestArticle.el;
      return bestArticle.el;
    }
    return document.body || document.documentElement;
  }

  function inlineTokenPrefixEscaped() {
    return INLINE_TOKEN_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function inlinePairRegex(kind) {
    return new RegExp(
      `⟦\\s*${inlineTokenPrefixEscaped()}\\s*${kind}\\s*(\\d+)\\s*⟧([\\s\\S]*?)⟦\\s*\\/\\s*${inlineTokenPrefixEscaped()}\\s*${kind}\\s*\\1\\s*⟧`,
      'gi',
    );
  }

  function inlineTokenRegex() {
    return new RegExp(`⟦\\s*\\/?\\s*${inlineTokenPrefixEscaped()}\\s*[LK]\\s*\\d+\\s*⟧`, 'gi');
  }

  function inlineOpening(kind, id) {
    return `⟦${INLINE_TOKEN_PREFIX}${kind}${id}⟧`;
  }

  function inlineClosing(kind, id) {
    return `⟦/${INLINE_TOKEN_PREFIX}${kind}${id}⟧`;
  }

  function looksLikeVerbatimLinkLabel(label) {
    const text = String(label || '').trim();
    if (!text || /\s/.test(text)) return false;
    if (/^(?:https?:\/\/|www\.)/i.test(text)) return true;
    if (/^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/.test(text)) return true;
    if (/[\/\\_]/.test(text)) return true;
    if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+(?:\([^)]*\))?$/.test(text)) return true;
    if (/^[a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*$/.test(text)) return true;
    if (/^[A-Za-z0-9_$.-]+\([^)]*\)$/.test(text)) return true;
    if (/^[A-Za-z0-9_$.-]*\d[A-Za-z0-9_$.-]*$/.test(text) && /[._-]/.test(text)) return true;
    return false;
  }

  function collectOwnTextWithLinks(root) {
    let markedOut = '';
    let plainOut = '';
    const links = [];
    const literals = [];
    const appendTextSegment = (segment) => {
      let lastIndex = 0;
      const bareLiteral = /\bhttps?:\/\/[^\s<>"'，。；、）)】]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/g;
      for (const match of segment.matchAll(bareLiteral)) {
        const before = segment.slice(lastIndex, match.index);
        markedOut += before;
        plainOut += before;
        const literal = { id: literals.length + 1, kind: 'text', text: match[0] };
        literals.push(literal);
        markedOut += `${inlineOpening('K', literal.id)}${literal.text}${inlineClosing('K', literal.id)}`;
        plainOut += literal.text;
        lastIndex = match.index + match[0].length;
      }
      const rest = segment.slice(lastIndex);
      markedOut += rest;
      plainOut += rest;
    };
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        appendTextSegment(node.nodeValue.replace(/\s+/g, ' '));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      const tag = el.tagName;
      if (tag === 'BR') {
        markedOut += '\n';
        plainOut += '\n';
        return;
      }
      if (TEXT_SKIP_TAGS.has(tag)) return;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return;
      if (el.getAttribute('translate') === 'no') return;
      if (el.classList.contains('notranslate') || el.classList.contains('yy-translation')) return;
      if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return;
      if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'VAR') {
        const literalText = collectOwnText(el);
        if (literalText) {
          const literal = {
            id: literals.length + 1,
            kind: 'code',
            tag: tag.toLowerCase(),
            text: literalText,
            className: typeof el.className === 'string' ? el.className.trim().slice(0, 200) : '',
          };
          literals.push(literal);
          markedOut += `${inlineOpening('K', literal.id)}${literal.text}${inlineClosing('K', literal.id)}`;
          plainOut += literal.text;
          return;
        }
      }
      if (tag === 'A') {
        const href = String(el.getAttribute('href') || '').trim();
        if (href && !/^\s*javascript:/i.test(href) && !el.querySelector(BLOCK_SELECTOR)) {
          const label = collectOwnText(el);
          if (label) {
            if (looksLikeVerbatimLinkLabel(label)) {
              const literal = {
                id: literals.length + 1,
                kind: 'link',
                text: label,
                href,
                target: el.getAttribute('target') || '',
                rel: el.getAttribute('rel') || '',
                title: el.getAttribute('title') || '',
                download: el.getAttribute('download') || '',
                className: typeof el.className === 'string' ? el.className.trim().slice(0, 200) : '',
              };
              literals.push(literal);
              markedOut += `${inlineOpening('K', literal.id)}${literal.text}${inlineClosing('K', literal.id)}`;
              plainOut += literal.text;
            } else {
              const id = links.length + 1;
              links.push({
                id,
                label,
                href,
                target: el.getAttribute('target') || '',
                rel: el.getAttribute('rel') || '',
                title: el.getAttribute('title') || '',
                download: el.getAttribute('download') || '',
                className: typeof el.className === 'string' ? el.className.trim().slice(0, 200) : '',
              });
              markedOut += `${inlineOpening('L', id)}${label}${inlineClosing('L', id)}`;
              plainOut += label;
            }
            return;
          }
        }
      }
      if (BLOCK_TAGS.has(tag)) return;
      for (const child of el.childNodes) walk(child);
    };
    for (const child of root.childNodes) walk(child);
    return {
      text: normalizeWhitespace(markedOut),
      plainText: normalizeWhitespace(plainOut),
      links,
      literals,
    };
  }

  function collectOwnText(root) {
    return collectOwnTextWithLinks(root).plainText;
  }

  function inlineProseText(markedText) {
    return String(markedText || '')
      .replace(inlinePairRegex('K'), ' ')
      .replace(inlinePairRegex('L'), '$2')
      .replace(inlineTokenRegex(), ' ');
  }

  function isProtectedNameHeading(el) {
    try {
      if (el.matches?.('h1.vcard-names')) return true;
      if (el.querySelector?.('.p-nickname, .vcard-username, [itemprop="additionalName"]')) return true;
      // GitHub repository-list headings contain the repository-name anchor and
      // a visibility badge ("Public", "Public template", ...). Translate the
      // description below the heading, never the repository identifier itself.
      if (el.querySelector?.('a[itemprop~="codeRepository"]')) return true;
    } catch {
      // Continue with the normal content checks.
    }
    return false;
  }

  function isProtectedRepositoryMeta(el) {
    try {
      if (!el.closest?.('li[itemprop="owns"], [itemtype$="schema.org/Code"]')) return false;
      if (el.closest?.('h1, h2, h3, h4, h5, h6, [itemprop="description"]')) return false;
      // GitHub's repository-list metadata row: programming language, license
      // and relative update time. It is page chrome, not prose to translate.
      return !!el.querySelector?.('[itemprop="programmingLanguage"], relative-time, time');
    } catch {
      return false;
    }
  }

  function shouldTranslateBlock(el, rich) {
    const prose = inlineProseText(rich.text);
    const cjk = (prose.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
    const latinWords = (prose.match(/[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’\-]*/g) || [])
      .filter((word) => word.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '').length >= 2);
    const letters = (prose.match(/\p{L}/gu) || []).length;
    if (!letters) return false;
    const heading = /^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading';
    if (isProtectedNameHeading(el)) return false;
    if (isProtectedRepositoryMeta(el)) return false;
    if (heading) {
      const nameWords = prose.toLowerCase().match(/[a-zà-öø-ÿ][a-zà-öø-ÿ'’\-]*/g) || [];
      if (nameWords.length === 2 && nameWords[0] === nameWords[1]) return false;
    }
    // Isolated Latin words are usually UI labels or field names. Keep real
    // headings, but do not spend model calls on "type", "MIT", "Status", etc.
    if (!cjk && latinWords.length <= 1) return false;
    if (!heading && cjk > 0 && cjk < 4 && latinWords.length <= 1) return false;
    // Short two-word labels without sentence punctuation are usually chrome,
    // table headers or navigation rather than prose.
    if (!heading && cjk === 0 && latinWords.length <= 2 && letters <= 24
      && !/[.!?…]$/.test(prose.trim())) return false;
    const literalChars = rich.literals.reduce((sum, literal) => sum + String(literal.text || '').length, 0);
    if (literalChars > 0) {
      const literalShare = literalChars / (literalChars + letters);
      // A short sentence whose bulk is inline code or a URL ("安装：npm install",
      // "DOM sample: <span…>") is not worth sending; prose with enough context
      // still gets translated while its inline code is restored verbatim.
      if (literalShare >= 0.4 && cjk < 12 && latinWords.length < 4) return false;
    }
    return true;
  }

  function collectEligibleElements(root, { feedCard = false } = {}) {
    const blockSelector = feedCard ? FEED_BLOCK_SELECTOR : BLOCK_SELECTOR;
    let nodes = [...root.querySelectorAll(blockSelector)];
    if (root.matches && root.matches(blockSelector)) nodes.unshift(root);
    if (feedCard) {
      // Some Reddit-style cards put the title directly in an anchor with
      // slot="title" (no inner heading). Only use that anchor when it has no
      // heading child, so normal cards keep their heading as the translation host.
      for (const a of root.querySelectorAll('a[slot="title"]')) {
        if (!a.querySelector('h1, h2, h3, h4')) nodes.push(a);
      }
    }
    // If the visible page has exactly one <h1> outside the chosen main content,
    // it is very likely the article title. Include it in the translation scope.
    if (!feedCard && root !== document.body) {
      const allH1 = [...document.querySelectorAll('h1')].filter((h) => {
        try {
          return isVisible(h) && !h.closest('nav, footer, aside, [role="navigation"], [role="contentinfo"]');
        } catch {
          return false;
        }
      });
      if (allH1.length === 1 && !root.contains(allH1[0])) nodes.push(allH1[0]);
    }
    nodes = [...new Set(nodes)];
    const qualified = [];
    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (el.closest(`${CANDIDATE_SKIP_SELECTOR}, #${OVERLAY_ID}, #${PAGE_STYLE_ID}`)) continue;
      if (isInBoilerplate(el, root)) continue;
      if (feedCard) {
        try {
          if (el.closest(FEED_EXTRA_SKIP_SELECTOR)) continue;
        } catch {
          continue;
        }
      }
      // Appending a block translation inside a flex/grid item would create an
      // extra layout cell (e.g. a byline). For semantic paragraphs/headings
      // this is harmless; for generic containers, skip such layouts instead
      // of breaking them.
      if (GENERIC_CONTAINER_TAGS.has(el.tagName)) {
        const display = getComputedStyle(el).display;
        if (/^(inline-)?(flex|grid)$/i.test(display)) continue;
      }
      const rich = collectOwnTextWithLinks(el);
      const text = rich.plainText;
      if (text.replace(/\s+/g, '').length < 2 || !hasLetters(text)) continue;
      if (!shouldTranslateBlock(el, rich)) continue;
      qualified.push({ el, text });
    }
    const containers = new Set();
    const qualifiedSet = new Set(qualified.map((q) => q.el));
    for (const { el } of qualified) {
      let parent = el.parentElement;
      while (parent && parent !== document.documentElement) {
        if (qualifiedSet.has(parent)) containers.add(parent);
        parent = parent.parentElement;
      }
    }
    return qualified.filter((q) => !containers.has(q.el));
  }

  // ---------------------------------------------------------------------------
  // Feed / timeline detection (Reddit-like home feeds, without hardcoding one site)
  // ---------------------------------------------------------------------------

  function detectFeedPlatform(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
    if (/(^|\.)reddit\.com$/.test(host)) return 'reddit';
    if (/(^|\.)(x\.com|twitter\.com)$/.test(host)) return 'x';
    if (/(^|\.)facebook\.com$/.test(host)) return 'facebook';
    if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
    if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
    if (host === 'news.ycombinator.com') return 'hacker_news';
    if (/(^|\.)threads\.(net|com)$/.test(host)) return 'threads';
    if (/(^|\.)bsky\.app$/.test(host)) return 'bluesky';
    if (/(^|\.)tumblr\.com$/.test(host)) return 'tumblr';
    if (/mastodon|fedi/.test(host)) return 'mastodon';
    if (/(^|\.)quora\.com$/.test(host)) return 'quora';
    return 'social_feed';
  }

  function isKnownFeedLocation(platform) {
    const p = location.pathname || '/';
    if (platform === 'reddit') return !/\/comments\//i.test(p);
    if (platform === 'x') return p === '/' || /^\/(home|explore|search|notifications|i\/bookmarks)(\/|$)/i.test(p);
    if (platform === 'facebook') return p === '/' || /^\/(home\.php|feed|groups\/)/i.test(p);
    if (platform === 'linkedin') return /^\/feed(\/|$)/i.test(p);
    if (platform === 'instagram') return p === '/' || /^\/(explore|reels)(\/|$)/i.test(p);
    if (platform === 'hacker_news') return /^\/(|news|newest|ask|show|best|front)$/i.test(p);
    if (['threads', 'bluesky', 'mastodon', 'tumblr', 'quora'].includes(platform)) return true;
    return false;
  }

  function isPromotedCard(card) {
    try {
      if (card.matches('shreddit-ad-post, [data-promoted="true"], [data-ad], [data-testid="ad"], .promoted, .sponsored')) return true;
      for (const attr of Array.from(card.attributes)) {
        const name = attr.name.toLowerCase();
        const value = String(attr.value || '').toLowerCase().trim();
        if (/promot|sponsor|advertis/.test(name)) {
          if (!value || !/^(false|0|no|off)$/i.test(value)) return true;
        } else if (value.length <= 80 && /(^|[\s_-])(promoted|sponsored|advertisement)([\s_-]|$)/i.test(value)) {
          return true;
        }
      }
      const start = String(card.innerText || '').trimStart().slice(0, 90);
      if (/^(promoted|sponsored|广告|贊助|赞助)(\b|\s|$)/i.test(start)) return true;
    } catch {
      return false;
    }
    return false;
  }

  function firstFeedText(card, selectors, max = 240) {
    for (const selector of selectors) {
      let candidates = [];
      try {
        candidates = [...card.querySelectorAll(selector)];
      } catch {
        candidates = [];
      }
      for (const el of candidates) {
        if (!isVisible(el)) continue;
        const text = trimStr(el.innerText || el.textContent || '', max);
        if (text) return text;
      }
    }
    return '';
  }

  function detectCommunity(card, platform) {
    try {
      for (const attr of Array.from(card.attributes)) {
        if (!/subreddit|community/i.test(attr.name)) continue;
        let value = trimStr(attr.value, 80);
        if (!value || /^(true|false|null|undefined)$/i.test(value)) continue;
        if (/^[A-Za-z0-9_]{2,30}$/.test(value)) value = `r/${value}`;
        return value;
      }
      if (platform === 'reddit') {
        for (const a of card.querySelectorAll('a[href*="/r/"]')) {
          const m = /^\/r\/([^/]+)/i.exec(a.getAttribute('href') || '');
          if (m) return `r/${decodeURIComponent(m[1]).slice(0, 60)}`;
        }
        const m = /(?:^|\s)r\/([A-Za-z0-9_]{2,30})/.exec(String(card.innerText || '').slice(0, 700));
        if (m) return `r/${m[1]}`;
      }
      if (['x', 'threads', 'bluesky', 'mastodon', 'tumblr', 'facebook', 'instagram', 'social_feed'].includes(platform)) {
        const user = card.querySelector('[data-testid="User-Name"], [data-testid="User-Name"] *');
        const text = trimStr(user?.innerText || '', 80);
        if (text) return text.split(/[·•\n]/)[0].trim().slice(0, 80);
      }
    } catch {
      // Community metadata is a nice-to-have; keep going without it.
    }
    return '';
  }

  function feedGroupIdFor(card) {
    const existing = feedCardIds.get(card);
    if (existing) return existing;
    feedCardIdSeq += 1;
    const id = `g${feedCardIdSeq}`;
    feedCardIds.set(card, id);
    return id;
  }

  function describeFeedCard(card, platform, id) {
    let title = firstFeedText(card, [
      '[slot="title"]', '[data-testid="tweetText"]', '[data-testid="post-title"]', '.titleline',
      '[data-testid="post-content"]', 'h1', 'h2', 'h3',
    ], 240);
    if (!title) title = trimStr(card.getAttribute('post-title') || '', 240);
    if (!title) return null;
    const flair = firstFeedText(card, ['[slot="flair"]', '[data-testid="post-flair"]', '.flair', '[class*="flair" i]'], 80);
    let postType = 'text';
    let linkHost = '';
    try {
      if (card.querySelector('video, [data-testid="videoPlayer"], iframe[src*="youtube"], iframe[src*="vimeo"]')) postType = 'video';
      else if (card.querySelector('img, picture')) postType = 'image';
      for (const a of card.querySelectorAll('a[href^="http"]')) {
        try {
          const url = new URL(a.href);
          if (url.hostname && url.hostname !== location.hostname) {
            linkHost = url.hostname.replace(/^www\./, '').slice(0, 100);
            if (!/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(url.pathname)) break;
          }
        } catch {
          // ignore malformed links
        }
      }
      if (postType === 'text' && linkHost) postType = 'link';
    } catch {
      postType = 'text';
    }
    return {
      id,
      el: card,
      community: detectCommunity(card, platform),
      title,
      flair,
      postType,
      linkHost,
      excerpt: plainTextExcludingTranslations(card, 380).slice(0, 360),
    };
  }

  function detectFeedContext(root, { preferNew = false } = {}) {
    try {
      if (!root || root === document.documentElement) return null;
      const platform = detectFeedPlatform(location.hostname);
      const path = location.pathname || '/';
      const detailPage = (platform === 'reddit' && /\/comments\//i.test(path))
        || (platform === 'x' && /\/status\//i.test(path))
        || (platform === 'instagram' && /^\/(p|reel|tv)\//i.test(path))
        || (platform === 'hacker_news' && path === '/item');
      if (detailPage) return null;
      // A single semantic <article> / articleBody is treated as a normal article page.
      if (root.matches?.('article, [itemprop="articleBody"]')) return null;
      let nodes = [...root.querySelectorAll(FEED_CARD_SELECTOR)];
      if (root.matches?.(FEED_CARD_SELECTOR)) nodes.push(root);
      nodes = [...new Set(nodes)].filter((el) => {
        try {
          if (!isVisible(el)) return false;
          if (el.closest(`#${OVERLAY_ID}, #${PAGE_STYLE_ID}`)) return false;
          if (isPromotedCard(el)) return false;
          // Comment threads (on article pages etc.) are not an information feed.
          if (el.closest('[class*="comment" i], [id*="comment" i], [data-testid*="comment" i]')) return false;
          return String(el.innerText || '').trim().length >= 12;
        } catch {
          return false;
        }
      });
      // If a card and its descendant both match (e.g. shreddit-post > article),
      // keep the outer card only.
      nodes = nodes.filter((n) => !nodes.some((other) => other !== n && other.contains(n)));
      if (nodes.length < 2) return null;
      const known = isKnownFeedLocation(platform);
      if (!known) {
        if (nodes.length < 3) return null;
        const signalCards = nodes.filter((card) => {
          if (card.querySelector('time')) return true;
          try {
            return [...card.querySelectorAll('button, [role="button"], a')].some((el) =>
              FEED_ACTION_RE.test(`${el.innerText || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`),
            );
          } catch {
            return false;
          }
        }).length;
        if (signalCards < 2) return null;
        // A normal article page can have a few related-post cards. If one
        // dominant article is not part of the same sibling card cluster, it is
        // an article + related links, not a feed — leave it in article mode.
        const lengths = nodes.map((el) => String(el.innerText || '').trim().length);
        const total = lengths.reduce((a, b) => a + b, 0);
        const dominantIndex = lengths.findIndex((len) => len >= total * 0.55);
        if (dominantIndex >= 0) {
          const dominant = nodes[dominantIndex];
          const parent = dominant.parentElement;
          const sharesParent = nodes.some((el) => el !== dominant && (
            el.parentElement === parent
            || el.parentElement?.parentElement === parent
            || (parent?.parentElement && el.parentElement === parent.parentElement)
          ));
          if (!sharesParent) return null;
        }
      }
      // Initial extraction scans from the top; incremental scans prefer the
      // newest cards so very long virtualized feeds still pick up new posts.
      const windowNodes = preferNew ? nodes.slice(-250) : nodes.slice(0, 250);
      const groups = windowNodes // evidence still samples only the first 10
        .map((el) => describeFeedCard(el, platform, feedGroupIdFor(el))).filter(Boolean);
      if (!groups.length) return null;
      return { isFeed: true, platform, groups };
    } catch {
      return null;
    }
  }

  function splitForLLM(text, maxLen = SPLIT_AT) {
    if (text.length <= maxLen) return { parts: [text], breaks: [] };
    const parts = [];
    const breaks = [];
    let rest = text;
    while (rest.length > maxLen) {
      const window = rest.slice(0, maxLen);
      let cut = maxLen;
      const sentence = Math.max(
        window.lastIndexOf('. '),
        window.lastIndexOf('! '),
        window.lastIndexOf('? '),
        window.lastIndexOf('。'),
        window.lastIndexOf('！'),
        window.lastIndexOf('？'),
        window.lastIndexOf('；'),
        window.lastIndexOf('; '),
      );
      const newline = window.lastIndexOf('\n');
      const space = window.lastIndexOf(' ');
      if (sentence > maxLen * 0.45) cut = sentence + 1;
      else if (newline > maxLen * 0.35) cut = newline;
      else if (space > maxLen * 0.4) cut = space;
      const raw = rest.slice(0, cut).trim();
      const after = rest.slice(cut);
      const isBreak = cut === newline || /^\s*\n/.test(after);
      if (raw) {
        parts.push(raw);
        breaks.push(isBreak ? '\n' : ' ');
      }
      rest = after.replace(/^\s+/, '');
    }
    if (rest.trim()) parts.push(rest.trim());
    return { parts, breaks: breaks.slice(0, Math.max(0, parts.length - 1)) };
  }

  function addTranslationUnit(el, text, groupId, state) {
    if (blockRecords.size >= state.maxBlocks || state.chars + text.length > state.maxChars) {
      state.truncated = true;
      return false;
    }
    let sourceText = text;
    let links = [];
    let literals = [];
    let wholeLink = null;
    try {
      const rich = collectOwnTextWithLinks(el);
      if (rich.plainText === text && (rich.links.length || rich.literals.length)) {
        if (rich.links.length === 1 && !rich.literals.length && rich.links[0].label === text) {
          // The whole block is one link (common for feed titles). Wrapping the
          // finished translation in a clone keeps the prompt token-free.
          wholeLink = rich.links[0];
        } else if (text.length <= SPLIT_AT) {
          // Inline links inside a block: ask the model to keep these paired
          // markers around the translated link label.
          sourceText = rich.text;
          links = rich.links;
          literals = rich.literals;
        }
      }
    } catch {
      sourceText = text;
      links = [];
      literals = [];
      wholeLink = null;
    }
    const baseId = `yy-b${++recordCounter}`;
    const { parts, breaks } = links.length || literals.length
      ? { parts: [sourceText], breaks: [] }
      : splitForLLM(text);
    const record = {
      baseId,
      el,
      groupId,
      partCount: parts.length,
      breaks,
      links,
      literals,
      wholeLink,
      translations: new Map(),
        applied: false,
        wrapper: null,
        hostWrap: null,
        translationEl: null,
        originalNodes: null,
        flowHosts: [],
      };
    blockRecords.set(baseId, record);
    processedElements.add(el);
    parts.forEach((part, index) => {
      const block = {
        id: parts.length === 1 ? baseId : `${baseId}-p${index + 1}`,
        text: part,
      };
      if (groupId) block.groupId = groupId;
      state.blocks.push(block);
      state.chars += part.length;
    });
    state.added += 1;
    return true;
  }

  function buildTranslationRecords(root, feedInfo = null) {
    blockRecords.clear();
    processedElements = new WeakSet();
    processedFeedCards = new WeakSet();
    const state = {
      blocks: [],
      chars: 0,
      maxBlocks: MAX_BLOCKS,
      maxChars: MAX_TOTAL_CHARS,
      truncated: false,
      added: 0,
    };
    if (feedInfo?.isFeed) {
      for (const group of feedInfo.groups) {
        const units = collectEligibleElements(group.el, { feedCard: true });
        if (!units.length) {
          processedFeedCards.add(group.el);
          continue;
        }
        let complete = true;
        for (const { el, text } of units) {
          if (!addTranslationUnit(el, text, group.id, state)) {
            complete = false;
            break;
          }
        }
        if (complete) processedFeedCards.add(group.el);
        if (!complete) break;
      }
    } else {
      for (const { el, text } of collectEligibleElements(root)) {
        if (!addTranslationUnit(el, text, '', state)) break;
      }
    }
    return {
      blocks: state.blocks,
      stats: {
        elements: blockRecords.size,
        blocks: state.blocks.length,
        chars: state.chars,
        truncated: state.truncated,
        groups: feedInfo?.isFeed ? feedInfo.groups.length : 0,
      },
    };
  }

  function buildMoreFeedRecords(feedInfo) {
    const state = {
      blocks: [],
      chars: 0,
      maxBlocks: blockRecords.size + MAX_MORE_BLOCKS,
      maxChars: MAX_MORE_CHARS,
      truncated: false,
      added: 0,
    };
    const groups = [];
    for (const group of feedInfo.groups) {
      if (processedFeedCards.has(group.el)) continue;
      const units = collectEligibleElements(group.el, { feedCard: true })
        .filter(({ el }) => !processedElements.has(el));
      if (!units.length) {
        processedFeedCards.add(group.el);
        continue;
      }
      let complete = true;
      let addedForCard = 0;
      for (const { el, text } of units) {
        if (!addTranslationUnit(el, text, group.id, state)) {
          complete = false;
          break;
        }
        addedForCard += 1;
      }
      if (addedForCard) groups.push(group);
      if (complete) processedFeedCards.add(group.el);
      if (!complete) break;
    }
    return {
      blocks: state.blocks,
      groups,
      stats: {
        elements: state.added,
        blocks: state.blocks.length,
        chars: state.chars,
        truncated: state.truncated,
        groups: groups.length,
      },
    };
  }

  function buildMoreArticleRecords(root) {
    const state = {
      blocks: [],
      chars: 0,
      maxBlocks: blockRecords.size + MAX_MORE_BLOCKS,
      maxChars: MAX_MORE_CHARS,
      truncated: false,
      added: 0,
    };
    for (const { el, text } of collectEligibleElements(root)) {
      if (processedElements.has(el)) continue;
      if (!addTranslationUnit(el, text, '', state)) break;
    }
    return {
      blocks: state.blocks,
      stats: {
        elements: state.added,
        blocks: state.blocks.length,
        chars: state.chars,
        truncated: state.truncated,
        groups: 0,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Page evidence (bounded, text only, never includes cookies or HTML source)
  // ---------------------------------------------------------------------------

  function trimStr(value, max = 300) {
    return String(value == null ? '' : value).replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function collectMeta() {
    const map = {};
    for (const meta of document.querySelectorAll('meta')) {
      const key = meta.getAttribute('name') || meta.getAttribute('property') || meta.getAttribute('itemprop');
      if (key && map[key] === undefined) map[key] = trimStr(meta.getAttribute('content'), 600);
    }
    return map;
  }

  function collectJsonLd() {
    const result = { types: [], names: [], headlines: [], publishers: [], authors: [], dates: [], sections: [], languages: [] };
    let visited = 0;
    const add = (list, value, max = 8) => {
      const v = trimStr(value, 200);
      if (v && list.length < max && !list.includes(v)) list.push(v);
    };
    const visit = (node, depth) => {
      if (!node || depth > 6 || visited > 180) return;
      visited += 1;
      if (Array.isArray(node)) {
        for (const item of node) visit(item, depth + 1);
        return;
      }
      if (typeof node !== 'object') return;
      const type = node['@type'];
      if (Array.isArray(type)) type.forEach((t) => add(result.types, t));
      else if (type) add(result.types, type);
      if (node.headline) add(result.headlines, node.headline);
      if (node.name) add(result.names, node.name);
      if (node.datePublished) add(result.dates, node.datePublished);
      if (node.articleSection) add(result.sections, node.articleSection);
      if (node.inLanguage) add(result.languages, node.inLanguage);
      if (node.publisher) {
        const publisher = Array.isArray(node.publisher) ? node.publisher : [node.publisher];
        for (const p of publisher) if (p && (p.name || typeof p === 'string')) add(result.publishers, p.name || p);
      }
      if (node.author) {
        const authors = Array.isArray(node.author) ? node.author : [node.author];
        for (const a of authors) if (a && (a.name || typeof a === 'string')) add(result.authors, a.name || a);
      }
      if (node['@graph']) visit(node['@graph'], depth + 1);
    };
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      const text = String(script.textContent || '').trim();
      if (!text || text.length > 300000) continue;
      try {
        visit(JSON.parse(text), 0);
      } catch {
        // Ignore malformed structured data from the page.
      }
    }
    return result;
  }

  function plainTextExcludingTranslations(root, maxLen = MAX_EVIDENCE_TEXT) {
    let out = '';
    const skipAlways = new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'VIDEO',
      'AUDIO', 'MAP', 'AREA', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'OPTGROUP', 'NAV',
      'ASIDE', 'FOOTER', 'MATH',
    ]);
    const walk = (node) => {
      if (out.length >= maxLen) return;
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue.replace(/\s+/g, ' ');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      if (el.classList?.contains('yy-translation') || el.classList?.contains('notranslate')) return;
      if (skipAlways.has(el.tagName)) return;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.getAttribute('translate') === 'no') return;
      const block = BLOCK_TAGS.has(el.tagName);
      if (block && out && !out.endsWith('\n')) out += '\n';
      for (const child of el.childNodes) {
        if (out.length >= maxLen) break;
        walk(child);
      }
      if (block && out && !out.endsWith('\n')) out += '\n';
    };
    walk(root);
    return normalizeWhitespace(out).slice(0, maxLen);
  }

  function guessLanguageLocal(langAttr, text) {
    const attr = String(langAttr || '').trim().toLowerCase().replace(/_/g, '-');
    const sample = String(text || '').slice(0, 6000);
    const count = (re) => (sample.match(re) || []).length;
    const han = count(/[\u3400-\u9fff]/g);
    const kana = count(/[\u3040-\u30ff]/g);
    const hangul = count(/[\uac00-\ud7af]/g);
    const cyrillic = count(/[\u0400-\u04ff]/g);
    const arabic = count(/[\u0600-\u06ff]/g);
    const latin = count(/[A-Za-z\u00c0-\u024f]/g);
    const total = han + kana + hangul + cyrillic + arabic + latin;
    if (total < 12) return attr ? attr.split('-')[0] : '';
    if (kana / total > 0.08) return 'ja';
    if (hangul / total > 0.25) return 'ko';
    if (han / total > 0.35) {
      if (/^zh-(tw|hk|mo|hant)/.test(attr) || /^zh-hant/.test(attr)) return 'zh-TW';
      return attr === 'zh' ? 'zh' : 'zh-CN';
    }
    if (cyrillic / total > 0.35) return 'ru';
    if (arabic / total > 0.35) return 'ar';
    if (latin / total > 0.35) return attr && !attr.startsWith('zh') ? attr.split('-')[0] : (attr.split('-')[0] || 'en');
    return attr ? attr.split('-')[0] : '';
  }

  function pickH1(root, meta) {
    for (const h of [...document.querySelectorAll('h1')]) {
      try {
        if (!isVisible(h) || !h.closest('nav, aside, footer')) continue;
      } catch {
        continue;
      }
      const text = trimStr(h.innerText || h.textContent, 300);
      if (!text) continue;
      if (root !== document.body && root.contains(h)) return text;
    }
    for (const h of [...document.querySelectorAll('h1')]) {
      try {
        if (!isVisible(h) || h.closest('nav, aside, footer')) continue;
      } catch {
        continue;
      }
      const text = trimStr(h.innerText || h.textContent, 300);
      if (text) return text;
    }
    return trimStr(meta['og:title'] || meta['twitter:title'], 300);
  }

  function collectEvidence(root = chooseContentRoot(), feedHint = undefined) {
    const feedInfo = feedHint === undefined ? detectFeedContext(root) : feedHint;
    const meta = collectMeta();
    const ld = collectJsonLd();
    const plain = plainTextExcludingTranslations(root, MAX_EVIDENCE_TEXT);
    const headings = [];
    for (const h of root.querySelectorAll('h1, h2, h3, h4')) {
      if (headings.length >= 16) break;
      if (!isVisible(h)) continue;
      const text = trimStr(h.innerText || h.textContent, 180);
      if (text && !headings.includes(text)) headings.push(text);
    }
    let breadcrumb = '';
    for (const el of document.querySelectorAll('[aria-label*="breadcrumb" i], .breadcrumb, .breadcrumbs, nav[aria-label*="breadcrumb" i]')) {
      if (!isVisible(el)) continue;
      const text = trimStr(el.innerText || el.textContent, 300);
      if (text) {
        breadcrumb = text;
        break;
      }
    }
    let canonical = '';
    try {
      const link = document.querySelector('link[rel="canonical"]');
      if (link?.href) canonical = link.href.slice(0, 1000);
    } catch {
      canonical = '';
    }
    const h1 = pickH1(root, meta);
    const siteName = trimStr(
      meta['og:site_name'] || meta['application-name'] || ld.publishers[0] || ld.names[0] || location.hostname.replace(/^www\./, ''),
      160,
    );
    const publisher = trimStr(
      ld.publishers[0] || meta['article:publisher'] || meta['citation_publisher'] || meta['dc.publisher'] || '',
      180,
    );
    const author = trimStr(
      meta['author'] || meta['article:author'] || meta['citation_author'] || ld.authors[0] || '',
      180,
    );
    const langAttr = document.documentElement.getAttribute('lang') || meta['content-language'] || meta['og:locale'] || '';
    const languageCode = guessLanguageLocal(langAttr, `${h1} ${plain.slice(0, 2500)}`);
    const description = trimStr(meta['description'] || meta['og:description'] || meta['twitter:description'] || '', 700);
    const keywords = trimStr(meta['keywords'] || '', 500);
    const jsonLdTypes = ld.types.slice(0, 10);
    const structuredTitle = ld.headlines[0] || ld.names[0] || '';
    const feedItems = feedInfo?.isFeed
      ? feedInfo.groups.slice(0, FEED_EVIDENCE_LIMIT).map((g) => ({
        id: g.id,
        community: g.community,
        title: g.title,
        flair: g.flair,
        postType: g.postType,
        linkHost: g.linkHost,
        excerpt: g.excerpt,
      }))
      : [];
    return {
      url: location.href.slice(0, 1500),
      host: location.hostname,
      path: location.pathname,
      canonical,
      titles: {
        documentTitle: trimStr(document.title, 300),
        h1,
        ogTitle: trimStr(meta['og:title'] || meta['twitter:title'] || '', 300),
        structuredTitle,
        citationTitle: trimStr(meta['citation_title'] || '', 300),
      },
      site: {
        name: siteName,
        applicationName: trimStr(meta['application-name'] || '', 160),
        publisher,
        author,
      },
      meta: {
        description,
        keywords,
        ogType: trimStr(meta['og:type'] || '', 80),
        articleSection: trimStr(meta['article:section'] || meta['article:section'] || ld.sections[0] || '', 160),
        publishedTime: trimStr(meta['article:published_time'] || meta['datePublished'] || ld.dates[0] || '', 80),
        modifiedTime: trimStr(meta['article:modified_time'] || meta['dateModified'] || '', 80),
        siteName: trimStr(meta['og:site_name'] || '', 160),
        locale: trimStr(meta['og:locale'] || '', 40),
        jsonLdTypes,
        journalTitle: trimStr(meta['citation_journal_title'] || '', 200),
        doi: trimStr(meta['citation_doi'] || meta['dc.identifier'] || '', 120),
      },
      headings,
      breadcrumb,
      excerpt: plain.slice(0, 4200),
      language: {
        htmlLang: trimStr(langAttr, 40),
        code: languageCode,
        confidence: languageCode ? 'medium' : 'low',
      },
      feed: feedInfo?.isFeed
        ? { isFeed: true, platform: feedInfo.platform, items: feedItems }
        : { isFeed: false },
      metaSiteName: siteName,
    };
  }

  function getEvidence(force = false) {
    const now = Date.now();
    if (!force && evidenceCache && evidenceCache.url === pageLocationKey() && now - evidenceCache.at < 8000) {
      return evidenceCache.data;
    }
    const data = collectEvidence();
    evidenceCache = { at: now, url: pageLocationKey(), data };
    return data;
  }

  function extractPage() {
    const root = chooseContentRoot();
    const feedInfo = detectFeedContext(root);
    const evidence = collectEvidence(root, feedInfo);
    evidenceCache = { at: Date.now(), url: pageLocationKey(), data: evidence };
    const built = buildTranslationRecords(root, feedInfo);
    const feed = feedInfo?.isFeed
      ? {
        isFeed: true,
        platform: feedInfo.platform,
        groups: feedInfo.groups.map(({ el, ...metadata }) => metadata),
      }
      : null;
    return {
      ok: true,
      evidence,
      blocks: built.blocks,
      stats: built.stats,
      mode: feed ? 'feed' : 'article',
      feed,
      discourseSite: isDiscourseSite(),
      notice: built.stats.truncated
        ? `页面较长，本次仅翻译了前 ${built.stats.elements} 个正文单元（约 ${built.stats.chars} 字符）。`
        : '',
    };
  }

  function extractMoreFeed() {
    if (!feedLiveWatch) {
      return { ok: true, blocks: [], mode: 'article', feed: null, evidence: null, notice: '' };
    }
    const root = chooseContentRoot();
    if (liveWatchMode === 'article') {
      const built = buildMoreArticleRecords(root);
      return {
        ok: true,
        evidence: built.blocks.length ? getEvidence() : null,
        blocks: built.blocks,
        stats: built.stats,
        mode: 'article',
        feed: null,
        notice: built.stats.truncated
          ? '本次仅补译了部分新内容，剩余内容会在页面继续更新时处理。'
          : '',
      };
    }
    const feedInfo = detectFeedContext(root, { preferNew: true });
    if (!feedInfo?.isFeed) {
      return { ok: true, blocks: [], mode: 'article', feed: null, evidence: null, notice: '' };
    }
    const built = buildMoreFeedRecords(feedInfo);
    return {
      ok: true,
      evidence: built.blocks.length ? getEvidence() : null,
      blocks: built.blocks,
      stats: built.stats,
      mode: 'feed',
      feed: {
        isFeed: true,
        platform: feedInfo.platform,
        groups: built.groups.map(({ el, ...metadata }) => metadata),
      },
      notice: built.stats.truncated
        ? '本次仅补译了部分新内容，剩余内容会在页面继续更新时处理。'
        : '',
    };
  }

  // ---------------------------------------------------------------------------
  // Applying translations, preserving the page's original DOM nodes
  // ---------------------------------------------------------------------------

  function parsePartId(id) {
    const match = /^(yy-b\d+)(?:-p(\d+))?$/.exec(String(id || ''));
    if (!match) return null;
    return { baseId: match[1], index: match[2] ? Number(match[2]) - 1 : 0 };
  }

  function isNoSpaceTarget(target) {
    const code = String(target?.code || '');
    if (/^(zh|ja)(-|$)/i.test(code)) return true;
    if (target?.isCustom) return /中文|汉语|漢語|文言|粤语|粵語|日文|日本語|Chinese|Japanese/i.test(String(target.name || ''));
    return false;
  }

  function joinTranslatedParts(record, target) {
    const pieces = [];
    for (let i = 0; i < record.partCount; i += 1) {
      pieces.push(record.translations.get(i) || '');
    }
    let out = pieces[0] || '';
    for (let i = 1; i < pieces.length; i += 1) {
      const originalBreak = record.breaks[i - 1];
      const sep = originalBreak === '\n' ? '\n' : (isNoSpaceTarget(target) ? '' : ' ');
      out += sep + pieces[i];
    }
    return out.trim();
  }

  function isLineClamped(el) {
    try {
      const cs = getComputedStyle(el);
      const lineClamp = Number.parseFloat(cs.getPropertyValue('-webkit-line-clamp'));
      if (Number.isFinite(lineClamp) && lineClamp > 0) return true;
      // Some feed previews use a fixed-height -webkit-box without an explicit
      // numeric clamp. If it clips overflow it has the same effect.
      return /^-webkit-(inline-)?box$/i.test(cs.display)
        && /(hidden|clip)/.test(`${cs.overflow} ${cs.overflowY}`);
    } catch {
      return false;
    }
  }

  const FLOW_STYLE_PROPS = [
    ['display', 'block'],
    ['-webkit-line-clamp', 'none'],
    ['line-clamp', 'none'],
    ['overflow', 'visible'],
    ['max-height', 'none'],
  ];

  /**
   * Reddit's feed cards clamp the post preview via -webkit-line-clamp (on the
   * body paragraph or a nearby wrapper). Appending a second block inside a
   * clamped -webkit-box squeezes the original and translation together and
   * keeps the original in the clamp. Temporarily turn the clamped ancestor
   * back into normal flow so both layers (or just the translation) are visible.
   */
  function unlockClampedAncestors(host) {
    const modified = [];
    let node = host;
    let depth = 0;
    while (node && node !== document.body && node !== document.documentElement && depth < 6) {
      if (isLineClamped(node)) {
        const saved = [];
        for (const [prop, value] of FLOW_STYLE_PROPS) {
          saved.push([prop, node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)]);
          node.style.setProperty(prop, value, 'important');
        }
        modified.push({ el: node, saved });
      }
      node = node.parentElement;
      depth += 1;
    }
    return modified;
  }

  function restoreClampedAncestors(record) {
    if (!Array.isArray(record?.flowHosts)) return;
    for (const { el, saved } of record.flowHosts) {
      for (const [prop, value, priority] of saved) {
        if (value) el.style.setProperty(prop, value, priority || '');
        else el.style.removeProperty(prop);
      }
    }
    record.flowHosts = [];
  }

  function createTranslationLink(link) {
    const a = document.createElement('a');
    try {
      a.setAttribute('href', String(link.href || ''));
      if (link.target) a.setAttribute('target', String(link.target));
      if (link.rel) a.setAttribute('rel', String(link.rel));
      if (link.title) a.setAttribute('title', String(link.title));
      if (link.download) a.setAttribute('download', String(link.download));
      if (link.className) a.className = String(link.className);
      a.setAttribute('data-yy-link', 'true');
    } catch {
      // Original attributes may have been changed by the page; the href is best effort.
    }
    return a;
  }

  function createLiteralNode(literal) {
    const text = String(literal?.text || '');
    if (literal?.kind === 'link') {
      const a = createTranslationLink(literal);
      a.textContent = text;
      a.setAttribute('data-yy-literal-link', 'true');
      return a;
    }
    if (literal?.kind === 'code') {
      const tag = ['code', 'kbd', 'samp', 'var'].includes(literal.tag) ? literal.tag : 'code';
      const el = document.createElement(tag);
      if (literal.className) el.className = String(literal.className);
      el.textContent = text;
      el.setAttribute('data-yy-literal', tag);
      return el;
    }
    return document.createTextNode(text);
  }

  function appendLiteralText(container, text, literals) {
    const byId = new Map((literals || []).map((literal) => [Number(literal.id), literal]));
    const pairRe = inlinePairRegex('K');
    let lastIndex = 0;
    const pushText = (value) => {
      if (!value) return;
      container.appendChild(document.createTextNode(value.replace(inlineTokenRegex(), '')));
    };
    for (const match of String(text || '').matchAll(pairRe)) {
      if (match.index > lastIndex) pushText(text.slice(lastIndex, match.index));
      const literal = byId.get(Number(match[1]));
      if (literal) container.appendChild(createLiteralNode(literal));
      else pushText(match[2]);
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) pushText(text.slice(lastIndex));
  }

  function appendMarkedTranslation(container, translated, links, literals) {
    const text = String(translated || '');
    const byId = new Map((links || []).map((link) => [Number(link.id), link]));
    let lastIndex = 0;
    for (const match of text.matchAll(inlinePairRegex('L'))) {
      if (match.index > lastIndex) appendLiteralText(container, text.slice(lastIndex, match.index), literals);
      const link = byId.get(Number(match[1]));
      if (link) {
        const a = createTranslationLink(link);
        a.textContent = match[2];
        container.appendChild(a);
      } else {
        appendLiteralText(container, match[2], literals);
      }
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) appendLiteralText(container, text.slice(lastIndex), literals);
  }

  function renderRecord(record, target) {
    if (record.applied) return;
    if (!record.el || !record.el.isConnected) return;
    if (record.translations.size < record.partCount) return;
    const translated = joinTranslatedParts(record, target);
    if (!translated) return;
    const flowHosts = unlockClampedAncestors(record.el);
    const originalNodes = Array.from(record.el.childNodes);
    const hostWrap = document.createElement('span');
    hostWrap.className = 'yy-wrap';
    hostWrap.setAttribute('data-yy-wrap', 'true');
    hostWrap.style.setProperty('display', 'block', 'important');
    const source = document.createElement('span');
    source.className = 'yy-source';
    source.setAttribute('data-yy-source', 'true');
    for (const child of originalNodes) source.appendChild(child);
    const trans = document.createElement('span');
    trans.className = 'yy-translation';
    trans.setAttribute('data-yy-translation', 'true');
    trans.setAttribute('translate', 'no');
    trans.setAttribute('dir', 'auto');
    if (target?.code && target.code !== 'custom') trans.setAttribute('lang', target.code);
    trans.setAttribute('data-yy-target', String(target?.name || target?.code || ''));
    const targetLabel = target?.name || target?.code || '译文';
    trans.title = `译域译文 · ${targetLabel}`;
    if (record.wholeLink) {
      const a = createTranslationLink(record.wholeLink);
      a.textContent = translated;
      trans.appendChild(a);
    } else if (record.links?.length || record.literals?.length) {
      appendMarkedTranslation(trans, translated, record.links, record.literals);
    } else {
      trans.textContent = translated;
    }
    hostWrap.append(source, trans);
    record.el.appendChild(hostWrap);
    record.originalNodes = originalNodes;
    record.wrapper = source;
    record.hostWrap = hostWrap;
    record.translationEl = trans;
    record.flowHosts = flowHosts;
    record.applied = true;
    applyRecordDisplayMode(record, currentDisplayMode);
  }

  function restoreRecord(record) {
    if (!record) return;
    restoreClampedAncestors(record);
    try {
      if (record.el?.isConnected && record.originalNodes) {
        record.el.replaceChildren(...record.originalNodes);
      } else if (record.hostWrap?.isConnected) {
        record.hostWrap.remove();
      }
    } catch {
      try {
        record.hostWrap?.remove();
        record.wrapper?.remove();
        record.translationEl?.remove();
      } catch {
        // Element may have been removed by the page; nothing else to do.
      }
    }
    record.applied = false;
    record.wrapper = null;
    record.hostWrap = null;
    record.translationEl = null;
  }

  function restoreAll(reason = 'restore') {
    stopJobHeartbeat();
    stopFeedAutoWatch();
    for (const record of blockRecords.values()) restoreRecord(record);
    blockRecords.clear();
    processedElements = new WeakSet();
    processedFeedCards = new WeakSet();
    activeJobId = null;
    latestJobState = null;
    pageProfile = null;
    if (reason !== 'navigation') hideToast();
  }

  function applyTranslations(msg) {
    if (!msg.jobId || msg.jobId !== activeJobId) {
      return { ok: false, error: '翻译任务已过期，已忽略旧译文。' };
    }
    const target = msg.target || {};
    const entries = Array.isArray(msg.translations) ? msg.translations : [];
    let accepted = 0;
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.text !== 'string') continue;
      const parsed = parsePartId(entry.id);
      if (!parsed) continue;
      const record = blockRecords.get(parsed.baseId);
      if (!record || parsed.index < 0 || parsed.index >= record.partCount) continue;
      if (record.applied) {
        accepted += 1;
        continue;
      }
      record.translations.set(parsed.index, entry.text.trim());
      accepted += 1;
      if (record.translations.size === record.partCount) renderRecord(record, target);
    }
    return { ok: true, applied: accepted };
  }

  // ---------------------------------------------------------------------------
  // Infinite-scroll feed continuation
  // ---------------------------------------------------------------------------

  function stopFeedAutoWatch() {
    feedLiveWatch = false;
    liveWatchMode = '';
    feedMoreDeferred = false;
    if (feedMoreTimer) {
      clearTimeout(feedMoreTimer);
      feedMoreTimer = null;
    }
    if (feedObserver) {
      feedObserver.disconnect();
      feedObserver = null;
    }
  }

  function ensureFeedObserver() {
    if (feedObserver || !document.body) return;
    feedObserver = new MutationObserver((mutations) => {
      if (!feedLiveWatch) return;
      // Any site can append a new card, list row, post or paragraph after the
      // first pass. Schedule a rescan for meaningful new DOM content instead
      // of only watching known feed cards and Discourse post selectors. The
      // rescan itself applies the normal visibility/boilerplate/eligibility
      // filters, so unrelated widgets still produce zero blocks.
      if (mutations.some(mutationAddsContentCandidate)) scheduleFeedMoreScan(650);
    });
    feedObserver.observe(document.body, { childList: true, characterData: true, subtree: true });
  }

  function contentCandidateIsSkipped(node) {
    try {
      if (node.closest?.(`#${OVERLAY_ID}, #${PAGE_STYLE_ID}, .yy-wrap`)) return true;
      if (node.closest?.(CANDIDATE_SKIP_SELECTOR)) return true;
      if (node.closest?.(BOILERPLATE_BASE)) return true;
    } catch {
      return true;
    }
    return false;
  }

  function mutationAddsContentCandidate(mutation) {
    if (mutation.type === 'characterData') {
      const node = mutation.target;
      if (!node?.parentElement || contentCandidateIsSkipped(node.parentElement)) return false;
      const value = String(node.nodeValue || '');
      return value.replace(/\s+/g, '').length >= 2 && hasLetters(value);
    }
    if (mutation.type !== 'childList') return false;
    for (const node of mutation.addedNodes || []) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = String(node.nodeValue || '');
        if (value.replace(/\s+/g, '').length >= 2 && hasLetters(value)
          && node.parentElement && !contentCandidateIsSkipped(node.parentElement)) return true;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      if (contentCandidateIsSkipped(node)) continue;
      const text = String(node.textContent || '');
      if (text.replace(/\s+/g, '').length < 2 || !hasLetters(text)) continue;
      try {
        if (node.matches(BLOCK_SELECTOR) || node.querySelector(BLOCK_SELECTOR)) return true;
      } catch {
        // Ignore odd page-owned nodes that cannot be queried.
      }
    }
    return false;
  }

  function scheduleFeedMoreScan(delay = 650) {
    if (!feedLiveWatch) return;
    if (feedMoreTimer) clearTimeout(feedMoreTimer);
    feedMoreTimer = setTimeout(() => {
      feedMoreTimer = null;
      void requestMoreFeedTranslation();
    }, delay);
  }

  async function requestMoreFeedTranslation() {
    if (!feedLiveWatch) return;
    if (latestJobState && (latestJobState.status === 'analyzing' || latestJobState.status === 'translating')) {
      feedMoreDeferred = true;
      return;
    }
    if (feedMoreBusy) {
      feedMoreDeferred = true;
      return;
    }
    feedMoreBusy = true;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'YY_TRANSLATE_MORE' });
      if (!res?.ok) return;
      if (res.busy) feedMoreDeferred = true;
    } catch {
      // Tab closing or extension context invalidated; there is nothing to do.
    } finally {
      feedMoreBusy = false;
      if (feedMoreDeferred && feedLiveWatch) {
        feedMoreDeferred = false;
        scheduleFeedMoreScan(900);
      }
    }
  }

  function updateFeedAutoWatch(state) {
    if (state?.status === 'done') {
      liveWatchMode = state.profile?.contentMode === 'feed' ? 'feed' : 'article';
      feedLiveWatch = true;
      ensureFeedObserver();
      scheduleFeedMoreScan(450);
    } else if (state?.status === 'done' || state?.status === 'skipped' || state?.status === 'error') {
      stopFeedAutoWatch();
    }
  }

  // ---------------------------------------------------------------------------
  // Job state → on-page feedback
  // ---------------------------------------------------------------------------

  function handleJobUpdate(state) {
    if (!state) return;
    latestJobState = state;
    if (state.jobId) activeJobId = state.jobId;
    if (Object.prototype.hasOwnProperty.call(state, 'profile')) pageProfile = state.profile || null;
    const domain = state.profile?.domain?.label || state.profile?.domain?.path || '';
    switch (state.status) {
      case 'analyzing':
        startJobHeartbeat(state.jobId);
        showToast('info', '正在研判页面语境', '识别内容来源、主题领域与文章标题，再为模型下达翻译指令。', { loading: true });
        startAnalyzingTicker();
        break;
      case 'translating': {
        startJobHeartbeat(state.jobId);
        stopAnalyzingTicker();
        const progress = state.progress || {};
        const percent = progress.percent || 0;
        showToast(
          'info',
          `${state.incremental ? '正在补译新内容' : '正在翻译'} ${percent}%`,
          `${state.incremental ? '本次新增' : '已处理'} ${state.incremental ? (state.incrementalCount || 0) : `${progress.done || 0}/${progress.total || 0}`} 段${domain ? ` · ${domain}` : ''}${state.notice ? `\n${state.notice}` : ''}`,
          { loading: true },
        );
        break;
      }
      case 'done': {
        stopJobHeartbeat();
        const note = state.notice ? `\n${state.notice}` : '';
        if (state.incremental) {
          showToast(
            'success',
            '新内容已翻译',
            state.notice || `已自动补译 ${state.incrementalCount || 0} 段新增内容`,
            { autoHide: 3200 },
          );
        } else {
          const total = state.progress?.total || 0;
          showToast('success', '翻译完成', `已翻译 ${total} 段${domain ? ` · ${domain}` : ''}${note}`, { autoHide: 4500 });
        }
        break;
      }
      case 'skipped':
        stopJobHeartbeat();
        showToast('info', '无需翻译', state.notice || '页面内容已是目标语言。', { autoHide: 6000 });
        break;
      case 'error': {
        stopJobHeartbeat();
        const partial = state.progress?.done > 0
          ? `\n已保留 ${state.progress.done}/${state.progress.total || 0} 段译文，可在弹窗中重试。`
          : '';
        showToast('error', state.incremental ? '新内容翻译未完成' : '翻译未完成', `${state.error?.message || '请稍后重试。'}${partial}`, { autoHide: 0 });
        break;
      }
      default:
        break;
    }
    updateFeedAutoWatch(state);
  }

  function applyRuntimeConfig(config, { initial = false } = {}) {
    if (!config || typeof config !== 'object') return;
    const prev = runtimeConfig;
    const targetChanged = prev.targetLanguage !== config.targetLanguage || prev.customTarget !== config.customTarget;
    runtimeConfig = config;
    applyDisplayMode(config.displayMode);
    if (!initial && (targetChanged || !config.outputEnabled)) {
      restoreAll('config');
      if (targetChanged) resetInputTranslation();
    }
    if (!config.inputEnabled || !config.configured) {
      closeInputPopover();
      resetInputTranslation();
    }
    lastReportedEditorCount = -1;
    reportEditorCount(true);
  }

  function shouldAutoTranslate() {
    return !!(
      runtimeConfig.autoTranslate &&
      runtimeConfig.configured &&
      runtimeConfig.outputEnabled
    );
  }

  function requestStartTranslation() {
    try {
      chrome.runtime.sendMessage({ type: 'YY_START_TRANSLATION' }).then((res) => {
        if (!res?.ok) {
          showToast('error', '无法开始翻译', res?.error?.message || '请确认模型配置后重试。', { autoHide: 0 });
        }
      }).catch(() => {
        showToast('error', '无法开始翻译', '无法连接译域后台，请刷新页面后重试。', { autoHide: 0 });
      });
    } catch {
      // The old content script stays in the page after an extension reload.
      // Its Chrome context is gone; don't emit an "invalidated context" error.
    }
  }

  // ---------------------------------------------------------------------------
  // Chrome messaging
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;
    const respond = (payload) => {
      try {
        sendResponse(payload);
      } catch {
        // Chrome throws if a content script from an older extension build is
        // still alive after a reload. There is nothing useful to send back.
      }
    };
    switch (msg.type) {
      case 'YY_RESTORE':
        restoreAll(msg.reason || 'restore');
        respond({ ok: true });
        return false;
      case 'YY_EXTRACT_PAGE':
        try {
          respond(extractPage());
        } catch (error) {
          respond({ ok: false, error: { message: errorInfoContent(error) } });
        }
        return false;
      case 'YY_EXTRACT_MORE':
        try {
          respond(extractMoreFeed());
        } catch (error) {
          respond({ ok: false, error: { message: errorInfoContent(error) } });
        }
        return false;
      case 'YY_APPLY_TRANSLATIONS':
        try {
          respond(applyTranslations(msg));
        } catch (error) {
          respond({ ok: false, error: errorInfoContent(error) });
        }
        return false;
      case 'YY_JOB_UPDATE':
        handleJobUpdate(msg.state);
        respond({ ok: true });
        return false;
      case 'YY_CONFIG_CHANGED':
        applyRuntimeConfig(msg.config);
        respond({ ok: true });
        return false;
      default:
        return false;
    }
  });

  function errorInfoContent(error) {
    return String(error?.message || error || '页面脚本处理失败');
  }

  // ---------------------------------------------------------------------------
  // URL changes (basic SPA support)
  // ---------------------------------------------------------------------------

  function onPossibleUrlChange() {
    const key = pageLocationKey();
    if (key === lastPageKey) return;
    lastPageKey = key;
    evidenceCache = null;
    restoreAll('navigation');
    feedCardIds = new WeakMap();
    feedCardIdSeq = 0;
    hideToast();
    resetInputTranslation();
    lastReportedEditorCount = -1;
    setTimeout(() => {
      reportEditorCount(true);
      if (shouldAutoTranslate()) requestStartTranslation();
    }, 1500);
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  async function boot() {
    injectPageStyle();
    ensureOverlay();
    applyDisplayMode('bilingual');
    attachInputListeners();
    let ready = null;
    try {
      ready = await chrome.runtime.sendMessage({
        type: 'YY_CONTENT_READY',
        url: location.href,
        discourseSite: isDiscourseSite(),
      });
    } catch {
      ready = null;
    }
    if (ready?.ok && ready.config) {
      runtimeConfig = { ...runtimeConfig, ...ready.config };
      applyDisplayMode(runtimeConfig.displayMode);
      reportEditorCount(true);
      pollTimer = setInterval(() => {
        if (shouldInputTranslate()) reportEditorCount(false);
        onPossibleUrlChange();
        if (inputEditor && !inputEditor.isConnected) resetInputTranslation();
      }, 2200);
      setTimeout(() => {
        reportEditorCount(true);
        if (shouldAutoTranslate()) requestStartTranslation();
      }, 900);
    }
  }

  // ---------------------------------------------------------------------------
  // Comment / reply box detection + automatic back-translation
  // ---------------------------------------------------------------------------

  const EDITOR_QUERY = [
    'textarea', 'input[type="text"]', 'input:not([type])',
    '[contenteditable="true"]', '[contenteditable=""]', '[contenteditable="plaintext-only"]',
    '[role="textbox"]',
  ].join(',');

  const COMMENT_HINT_RE = /(?:leave|write|add|post|submit|share|type|enter|drop|start|join|view|read)?\s*(?:a\s+|your\s+|the\s+)?(?:comment|comments|reply|replies|response|responses|review|reviews|feedback|thoughts?|opinion|discussion|conversation)\b|what(?:'s| is) on your mind|say something|join the conversation|share your thoughts|add to the discussion|start a discussion|留言|评论|回复|评价|反馈|吐槽|说说|想法|讨论|发表|回帖|コメント|返信|댓글|답글|후기|리뷰|отзыв|коммент|обсужд|comentario|comentarios|opinión|opinar|responder|commentaire|commentaires|répondre|kommentar|kommentare|antworten|commento|commenti|rispondere|yorum|yorumlar|komentar|tanggapan|bình luận|trả lời|ความคิดเห็น|ตอบกลับ|تعليق|تعليقات|رد|نظر/i;

  const SEND_CONTROL_RE = /(?:^|[^a-z])(post|send|submit|publish|reply|comment|respond|tweet|toot|boost)(?:[^a-z]|$)|发送|发布|发表|提交|回复|评论|留言|回帖|转发|寄送|送信|投稿|返信|公開|게시|등록|전송|답글|댓글|보내기|enviar|publicar|responder|comentar|senden|veröffentlichen|antworten|kommentieren|publier|répondre|envoyer|inviare|pubblicare|rispondere|отправить|опубликовать|ответить|إرسال|نشر|رد/i;

  const NEGATIVE_CONTROL_RE = /cancel|close|preview|save|draft|discard|back|delete|remove|edit|report|login|sign in|subscribe|search|cancelar|cerrar|vista previa|guardar|annuler|fermer|aperçu|enregistrer|abbrechen|schließen|vorschau|speichern|取消|关闭|预览|草稿|删除|编辑|返回|举报|登录|搜索|キャンセル|閉じる|プレビュー|취소|닫기|미리보기|отмена|отменить|предпросмотр|إلغاء|إغلاق/i;

  let inputComposing = false;
  let rafPending = false;

  function freshInputState() {
    return {
      draft: '',
      mode: 'hidden', // hidden | loading | preview | confirm | applied | already | error
      loading: false,
      result: null,
      resultDraft: '',
      error: '',
      pendingSubmit: null,
      appliedText: null,
      sourceDraft: '',
      targetLabel: '',
      detectedLanguage: '',
    };
  }

  function shouldInputTranslate() {
    return !!(runtimeConfig.inputEnabled && runtimeConfig.configured);
  }

  function normalizeDraft(text) {
    return String(text == null ? '' : text)
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  function getEditorKind(el) {
    if (!(el instanceof Element)) return null;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return 'textarea';
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'search' ? 'input' : null;
    }
    if (el.isContentEditable) {
      const attr = (el.getAttribute('contenteditable') || '').toLowerCase();
      if (attr === 'true' || attr === '' || attr === 'plaintext-only') return 'contenteditable';
    }
    return null;
  }

  function findEditableRoot(target) {
    if (!(target instanceof Element)) return null;
    if (target.matches('textarea, input')) return target;
    if (target.isContentEditable) {
      const root = target.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
      if (root) return root;
    }
    const roleRoot = target.closest('[role="textbox"]');
    if (roleRoot) {
      if (roleRoot.matches('textarea, input')) return roleRoot;
      const nested = roleRoot.querySelector('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
      return nested || roleRoot;
    }
    return null;
  }

  function readEditorValue(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return String(el.value || '');
    return String(el.innerText || el.textContent || '');
  }

  function isEligibleEditor(el) {
    const kind = getEditorKind(el);
    if (!kind) return false;
    if (!isVisible(el)) return false;
    if (el.closest(`#${OVERLAY_ID}`)) return false;
    if (el.closest('.monaco-editor, .CodeMirror, .cm-editor, .ace_editor, [data-code-editor]')) return false;
    if (kind !== 'contenteditable') {
      if (el.disabled || el.readOnly) return false;
      if (el.getAttribute('aria-disabled') === 'true') return false;
      if (kind === 'input' && el.type === 'search') return false;
    }
    const roleRoot = el.closest('[role="textbox"]');
    const attrParts = [
      el.getAttribute('name'), el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'),
      el.getAttribute('aria-placeholder'), el.getAttribute('data-placeholder'), el.getAttribute('title'),
      el.getAttribute('class'),
    ];
    if (roleRoot && roleRoot !== el) {
      attrParts.push(roleRoot.getAttribute('aria-label'), roleRoot.getAttribute('aria-placeholder'), roleRoot.getAttribute('data-placeholder'), roleRoot.getAttribute('class'));
    }
    const attrs = attrParts.filter(Boolean).join(' ').slice(0, 1000);
    let labelText = '';
    try {
      if (el.labels) for (const label of el.labels) labelText += ` ${label.innerText || label.textContent || ''}`;
      if (el.getAttribute('aria-labelledby')) {
        for (const id of el.getAttribute('aria-labelledby').split(/\s+/).slice(0, 3)) {
          labelText += ` ${document.getElementById(id)?.innerText || ''}`;
        }
      }
    } catch {
      // Labels are optional context.
    }
    const ownText = `${attrs} ${labelText}`.slice(0, 1400);
    // Search boxes, coupon fields and login fields should never become comment helpers.
    if (/(^|[\s_-])(search|filter|coupon|promo|captcha|password|email)([\s_-]|$)/i.test(attrs)) return false;
    if (/(^|[\s_-])(search|filter)([\s_-]|$)/i.test(ownText)) return false;

    // Collect a small amount of nearby visible copy (form / comment widget context).
    let context = ownText;
    let container = el.closest('form');
    if (!container) {
      let p = el.parentElement;
      for (let depth = 0; depth < 4 && p && p !== document.body; depth += 1) {
        const t = String(p.innerText || '').replace(/\s+/g, ' ').trim();
        if (t.length > 1400) break;
        context += ` ${t}`;
        p = p.parentElement;
      }
    } else {
      const formText = String(container.innerText || '').replace(/\s+/g, ' ').trim();
      if (formText.length <= 1800) context += ` ${formText}`;
      for (const legend of container.querySelectorAll('legend, label, button, [role="button"], input[type="submit"]')) {
        context += ` ${legend.innerText || legend.value || legend.getAttribute('aria-label') || ''}`;
      }
    }
    context = context.replace(/\s+/g, ' ').slice(0, 2200);
    // A single-line text input must have an explicit comment hint on itself/label,
    // otherwise author name / email fields in a comment form would be mistaken for drafts.
    if (kind === 'input') {
      return COMMENT_HINT_RE.test(ownText);
    }
    return COMMENT_HINT_RE.test(context);
  }

  function scanEligibleEditors() {
    const found = new Set();
    for (const el of document.querySelectorAll(EDITOR_QUERY)) {
      const root = findEditableRoot(el);
      if (root && !found.has(root) && isEligibleEditor(root)) found.add(root);
    }
    return [...found];
  }

  function getEditorsInScope(scope) {
    if (!(scope instanceof Element)) return [];
    const found = new Set();
    if (scope.matches?.(EDITOR_QUERY)) {
      const root = findEditableRoot(scope);
      if (root) found.add(root);
    }
    for (const el of scope.querySelectorAll(EDITOR_QUERY)) {
      const root = findEditableRoot(el);
      if (root) found.add(root);
    }
    return [...found].filter((el) => {
      try {
        return isEligibleEditor(el);
      } catch {
        return false;
      }
    });
  }

  function pickEditorFromScope(scope) {
    const editors = getEditorsInScope(scope);
    if (!editors.length) return null;
    if (inputEditor && editors.includes(inputEditor) && hasLetters(normalizeDraft(readEditorValue(inputEditor)))) return inputEditor;
    if (inputEditor && editors.includes(inputEditor) && editors.length === 1) return inputEditor;
    return editors.find((el) => hasLetters(normalizeDraft(readEditorValue(el)))) || editors[0];
  }

  function reportEditorCount(force = false) {
    const active = shouldInputTranslate();
    let count = 0;
    if (active) {
      try {
        count = scanEligibleEditors().length;
      } catch {
        count = 0;
      }
    }
    if (!force && count === lastReportedEditorCount) return;
    lastReportedEditorCount = count;
    try {
      chrome.runtime.sendMessage({ type: 'YY_REPORT_EDITORS', count }).catch(() => {});
    } catch {
      // Extension context may have been invalidated after an update; page survives until reload.
    }
  }

  // ---- Detecting "user is trying to post a comment" -------------------------

  function isNegativeControl(el) {
    const label = [
      el.innerText, el.value, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('name'),
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!label) return false;
    if (NEGATIVE_CONTROL_RE.test(label) && !SEND_CONTROL_RE.test(label)) return true;
    return false;
  }

  function isSendLikeControl(el) {
    if (!(el instanceof Element)) return false;
    if (el.closest(`#${OVERLAY_ID}`)) return false;
    if (el.matches('[disabled], [aria-disabled="true"]')) return false;
    if (!el.matches('button, input[type="submit"], input[type="button"], [role="button"]')) return false;
    const label = [
      el.innerText, el.value, el.getAttribute('aria-label'), el.getAttribute('title'),
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (NEGATIVE_CONTROL_RE.test(label) && !SEND_CONTROL_RE.test(label)) return false;
    const nativeSubmit = (
      (el.tagName === 'BUTTON' && el.type === 'submit') ||
      (el.tagName === 'INPUT' && el.type === 'submit')
    ) && !!el.form;
    if (label && SEND_CONTROL_RE.test(label)) return true;
    if (nativeSubmit && !label) return true;
    return nativeSubmit && !!label && !NEGATIVE_CONTROL_RE.test(label);
  }

  function findEditorNearControl(control) {
    const form = control.closest('form');
    if (form) return pickEditorFromScope(form);
    let p = control.parentElement;
    for (let depth = 0; depth < 8 && p && p !== document.body && p !== document.documentElement; depth += 1) {
      const editors = getEditorsInScope(p);
      if (editors.length) {
        if (inputEditor && editors.includes(inputEditor) && hasLetters(normalizeDraft(readEditorValue(inputEditor)))) return inputEditor;
        return editors.find((el) => hasLetters(normalizeDraft(readEditorValue(el)))) || editors[0];
      }
      p = p.parentElement;
    }
    return null;
  }

  function needsInputAction(editor, draft) {
    if (!shouldInputTranslate() || !isEligibleEditor(editor)) return false;
    if (!draft || !hasLetters(draft)) return false;
    if (draft.length > 8000) return false;
    if (inputEditor === editor && inputState.draft === draft) {
      if (inputState.appliedText !== null && normalizeDraft(inputState.appliedText) === draft) return false;
      if (inputState.result && inputState.resultDraft === draft && inputState.result.alreadyTarget) return false;
    }
    return true;
  }

  function attemptSubmit(event, editor, pending) {
    const draft = normalizeDraft(readEditorValue(editor));
    if (!needsInputAction(editor, draft)) {
      if (inputEditor === editor) hideInputPopover();
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    event.stopPropagation();
    handleInterceptedSubmit(editor, draft, pending);
    return true;
  }

  function handleInterceptedSubmit(editor, draft, pending) {
    if (inputEditor !== editor) beginInputSession(editor);
    // If a preview request is still in flight for this exact draft, simply tell
    // it that the user clicked send; its result will turn into a confirmation card.
    if (inputState.mode === 'loading' && inputState.draft === draft) {
      inputState.pendingSubmit = pending;
      renderInputPopover();
      return;
    }
    // A preview already exists: reuse it instead of paying for a second LLM call.
    if (inputState.result && inputState.resultDraft === draft) {
      inputState.pendingSubmit = pending;
      applyTranslationToInput(editor, draft, inputState.result.translation, { confirmSubmit: true, pending });
      return;
    }
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = null;
    }
    inputSeq += 1;
    inputState.draft = draft;
    inputState.pendingSubmit = pending;
    inputState.result = null;
    inputState.resultDraft = '';
    inputState.error = '';
    inputState.loading = true;
    inputState.mode = 'loading';
    renderInputPopover();
    runInputTranslation(editor, draft, inputSeq);
  }

  function onClickCapture(event) {
    if (event.button !== undefined && event.button !== 0) return;
    if (isOverlayEvent(event)) return;
    if (!shouldInputTranslate()) return;
    const target = event.target instanceof Element
      ? event.target.closest('button, input[type="submit"], input[type="button"], [role="button"]')
      : null;
    if (!target || !isSendLikeControl(target)) return;
    const editor = findEditorNearControl(target);
    if (!editor) return;
    attemptSubmit(event, editor, { kind: 'click', trigger: target });
  }

  function onFormSubmitCapture(event) {
    if (isOverlayEvent(event) || !shouldInputTranslate()) return;
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const editors = getEditorsInScope(form);
    if (!editors.length) return;
    const submitter = event.submitter || null;
    if (submitter && isNegativeControl(submitter)) return;
    const withText = editors.filter((el) => hasLetters(normalizeDraft(readEditorValue(el))));
    if (!withText.length) return;
    const editor = (inputEditor && withText.includes(inputEditor)) ? inputEditor : withText[0];
    attemptSubmit(event, editor, { kind: 'form', form, submitter });
  }

  function onKeydownCapture(event) {
    if (!shouldInputTranslate() || isOverlayEvent(event)) return;
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    const editor = findEditableRoot(event.target);
    if (!editor || !isEligibleEditor(editor)) return;
    attemptSubmit(event, editor, { kind: 'key', editor, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
  }

  function resumeOriginalSubmit(pending) {
    if (!pending) return;
    try {
      if (pending.kind === 'click') {
        if (pending.trigger?.isConnected) {
          pending.trigger.click();
          return;
        }
      } else if (pending.kind === 'form') {
        const { form, submitter } = pending;
        if (form?.isConnected) {
          if (submitter?.isConnected) {
            try {
              form.requestSubmit(submitter);
            } catch {
              submitter.click();
            }
          } else {
            try {
              form.requestSubmit();
            } catch {
              form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            }
          }
          return;
        }
      } else if (pending.kind === 'key') {
        if (pending.editor?.isConnected) {
          pending.editor.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
            ctrlKey: pending.ctrlKey === true, metaKey: pending.metaKey === true,
            bubbles: true, cancelable: true, composed: true,
          }));
        }
      }
    } catch {
      // The site's UI may have re-rendered; the translated draft remains in the field.
    }
  }

  // ---- Popover UI ------------------------------------------------------------

  function bindOverlayButtons() {
    const ui = overlay;
    if (!ui || ui.bound) return;
    ui.bound = true;
    ui.popClose.addEventListener('click', hideInputPopover);
    ui.popDismiss.addEventListener('click', hideInputPopover);
    ui.popCopy.addEventListener('click', async () => {
      const text = inputState.result?.translation || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        ui.popCopy.textContent = '已复制';
      } catch {
        ui.popCopy.textContent = '复制失败';
      }
      setTimeout(() => { ui.popCopy.textContent = '复制'; }, 1300);
    });
    ui.popUse.addEventListener('click', () => {
      if (!inputEditor || !inputState.result?.translation) return;
      applyTranslationToInput(inputEditor, inputState.resultDraft || inputState.draft, inputState.result.translation, { confirmSubmit: false });
    });
    ui.popSend.addEventListener('click', () => {
      if (!inputEditor || inputState.mode !== 'confirm' || !inputState.pendingSubmit) return;
      const pending = inputState.pendingSubmit;
      hideInputPopover();
      resumeOriginalSubmit(pending);
    });
    ui.popUndo.addEventListener('click', () => {
      if (!inputEditor) return;
      const restore = inputState.sourceDraft || '';
      const previousTargetLabel = inputState.targetLabel;
      setEditorValueProgrammatically(inputEditor, restore);
      const draft = normalizeDraft(readEditorValue(inputEditor));
      inputSeq += 1;
      if (inputTimer) {
        clearTimeout(inputTimer);
        inputTimer = null;
      }
      inputState = freshInputState();
      inputState.draft = draft;
      inputState.targetLabel = previousTargetLabel;
      if (overlay) overlay.popover.hidden = true;
    });
    ui.popRetry.addEventListener('click', () => {
      if (!inputEditor || !shouldInputTranslate()) return;
      const draft = normalizeDraft(readEditorValue(inputEditor));
      if (!draft || !hasLetters(draft)) {
        hideInputPopover();
        return;
      }
      inputSeq += 1;
      inputState.draft = draft;
      inputState.error = '';
      inputState.loading = true;
      inputState.mode = 'loading';
      renderInputPopover();
      runInputTranslation(inputEditor, draft, inputSeq);
    });
  }

  function renderInputPopover() {
    const ui = ensureOverlay();
    const state = inputState;
    if (state.mode === 'hidden' || !inputEditor) {
      ui.popover.hidden = true;
      return;
    }
    ui.popover.hidden = false;
    ui.popTarget.textContent = state.targetLabel ? `→ ${state.targetLabel}` : '→ 页面源语言';
    ui.popLoading.hidden = true;
    ui.popText.hidden = true;
    ui.popError.hidden = true;
    for (const btn of [ui.popUndo, ui.popCopy, ui.popDismiss, ui.popRetry, ui.popUse, ui.popSend]) {
      btn.hidden = true;
      if (btn === ui.popCopy) btn.textContent = '复制';
    }
    const result = state.result;
    switch (state.mode) {
      case 'loading':
        ui.popLoading.hidden = false;
        ui.popLoading.textContent = state.targetLabel
          ? `正在回译为 ${state.targetLabel}，保留原语气与语境…`
          : '正在识别页面源语言并回译，保留原语气与语境…';
        ui.popMeta.textContent = '会先研判页面来源、领域与源语言，再翻译草稿。';
        break;
      case 'preview':
        ui.popMeta.innerHTML = '';
        ui.popMeta.append('检测到 ');
        const detected = document.createElement('b');
        detected.textContent = state.detectedLanguage || '外语草稿';
        ui.popMeta.append(detected);
        ui.popMeta.append(` · 将复刻为页面源语言${state.targetLabel ? ` ${state.targetLabel}` : ''}`);
        ui.popText.hidden = false;
        ui.popText.textContent = result?.translation || '';
        ui.popCopy.hidden = false;
        ui.popDismiss.hidden = false;
        ui.popUse.hidden = false;
        break;
      case 'confirm':
        ui.popMeta.textContent = `已自动译为${state.targetLabel ? ` ${state.targetLabel}` : '页面源语言'} · 确认后才会发送`;
        ui.popText.hidden = false;
        ui.popText.textContent = result?.translation || '';
        ui.popUndo.hidden = false;
        ui.popCopy.hidden = false;
        ui.popSend.hidden = false;
        break;
      case 'applied':
        ui.popMeta.textContent = '已填入输入框 · 你可以继续编辑，确认后自行发送';
        ui.popText.hidden = false;
        ui.popText.textContent = result?.translation || '';
        ui.popUndo.hidden = false;
        ui.popCopy.hidden = false;
        break;
      case 'already':
        ui.popMeta.textContent = `草稿已是页面源语言${state.targetLabel ? ` ${state.targetLabel}` : ''}，无需回译。`;
        ui.popDismiss.hidden = false;
        ui.popDismiss.textContent = '知道了';
        break;
      case 'error':
        ui.popMeta.textContent = state.pendingSubmit
          ? '回译没有完成 · 发送已暂停，草稿仍保留在输入框中'
          : '回译没有完成 · 草稿仍保留在输入框中';
        ui.popError.hidden = false;
        ui.popError.textContent = state.error || '请稍后重试。';
        ui.popRetry.hidden = false;
        ui.popDismiss.hidden = false;
        break;
      default:
        break;
    }
    positionInputPopover();
  }

  function positionInputPopover() {
    if (!overlay || overlay.popover.hidden || !inputEditor || !inputEditor.isConnected) return;
    const rect = inputEditor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      overlay.popover.hidden = true;
      return;
    }
    const card = overlay.popover;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const gap = 10;
    const margin = 12;
    let left;
    let top;
    if (rect.right + gap + cw <= vw - margin) {
      left = rect.right + gap;
      top = clamp(rect.top, margin, Math.max(margin, vh - ch - margin));
    } else if (rect.top - gap - ch >= margin) {
      left = clamp(rect.right - cw, margin, Math.max(margin, vw - cw - margin));
      top = rect.top - gap - ch;
    } else if (rect.bottom + gap + ch <= vh - margin) {
      left = clamp(rect.right - cw, margin, Math.max(margin, vw - cw - margin));
      top = rect.bottom + gap;
    } else if (rect.left - gap - cw >= margin) {
      left = rect.left - gap - cw;
      top = clamp(rect.top, margin, Math.max(margin, vh - ch - margin));
    } else {
      left = clamp(rect.right - cw, margin, Math.max(margin, vw - cw - margin));
      top = clamp(rect.top - gap - ch, margin, Math.max(margin, vh - ch - margin));
    }
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function scheduleInputReposition() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      positionInputPopover();
    });
  }

  function hideInputPopover() {
    if (!overlay) return;
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = null;
    }
    if (inputState.mode === 'loading') {
      inputSeq += 1;
      inputState.loading = false;
    }
    inputState.pendingSubmit = null;
    inputState.mode = 'hidden';
    overlay.popover.hidden = true;
  }

  function closeInputPopover() {
    hideInputPopover();
  }

  function beginInputSession(editor) {
    if (inputEditor === editor) return;
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = null;
    }
    inputSeq += 1;
    inputEditor = editor;
    const target = pageProfile?.sourceLanguage?.nameZh || pageProfile?.sourceLanguage?.name || '';
    inputState = freshInputState();
    inputState.draft = normalizeDraft(readEditorValue(editor));
    inputState.targetLabel = target;
    if (overlay) overlay.popover.hidden = true;
  }

  function resetInputTranslation() {
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = null;
    }
    inputSeq += 1;
    inputComposing = false;
    inputEditor = null;
    inputState = freshInputState();
    if (overlay) overlay.popover.hidden = true;
  }

  // ---- Writing back into textarea / React inputs / contenteditable ----------

  function setEditorValueProgrammatically(editor, text) {
    programmaticEdit = true;
    try {
      if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
        const proto = editor.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        try { editor.focus({ preventScroll: true }); } catch { editor.focus(); }
        if (setter) setter.call(editor, text);
        else editor.value = text;
        try {
          editor.dispatchEvent(new InputEvent('input', {
            bubbles: true, composed: true, inputType: 'insertReplacementText', data: text,
          }));
        } catch {
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        }
        editor.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        try { editor.focus({ preventScroll: true }); } catch { editor.focus(); }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(editor);
        selection?.removeAllRanges();
        selection?.addRange(range);
        let ok = false;
        try {
          ok = document.execCommand('insertText', false, text);
        } catch {
          ok = false;
        }
        if (!ok || normalizeDraft(readEditorValue(editor)) !== normalizeDraft(text)) {
          editor.textContent = text;
          try {
            editor.dispatchEvent(new InputEvent('input', {
              bubbles: true, composed: true, inputType: 'insertReplacementText', data: text,
            }));
          } catch {
            editor.dispatchEvent(new Event('input', { bubbles: true }));
          }
          editor.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    } finally {
      programmaticEdit = false;
    }
  }

  function applyTranslationToInput(editor, sourceDraft, translation, { confirmSubmit = false, pending = null } = {}) {
    setEditorValueProgrammatically(editor, translation);
    const actual = normalizeDraft(readEditorValue(editor));
    inputState.draft = actual;
    inputState.sourceDraft = sourceDraft;
    inputState.appliedText = actual;
    inputState.loading = false;
    inputState.error = '';
    inputState.pendingSubmit = confirmSubmit ? pending : null;
    inputState.mode = confirmSubmit ? 'confirm' : 'applied';
    renderInputPopover();
  }

  function onInputDraftChanged(editor, draft) {
    const switchedEditor = inputEditor !== editor;
    if (switchedEditor) {
      beginInputSession(editor);
      // beginInputSession seeds draft from the field (which already contains
      // the newly typed text). Mark it as not-yet-handled so the first input
      // event on an editor actually schedules the preview.
      inputState.draft = null;
    }
    if (draft === inputState.draft) return;
    inputSeq += 1;
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = null;
    }
    inputState.draft = draft;
    inputState.pendingSubmit = null;
    inputState.loading = false;
    inputState.error = '';
    inputState.result = null;
    inputState.resultDraft = '';
    inputState.appliedText = null;
    inputState.sourceDraft = '';
    inputState.mode = 'hidden';
    if (overlay) overlay.popover.hidden = true;
    if (!draft || !hasLetters(draft)) return;
    if (draft.length > 8000) {
      inputState.mode = 'error';
      inputState.error = '草稿超过 8000 字符，请精简后再试。';
      renderInputPopover();
      return;
    }
    if (!shouldInputTranslate()) return;
    const seq = inputSeq;
    inputTimer = setTimeout(() => {
      inputTimer = null;
      if (seq !== inputSeq || inputEditor !== editor || !shouldInputTranslate()) return;
      if (normalizeDraft(readEditorValue(editor)) !== draft) return;
      startInputRequest(editor, draft, seq);
    }, COMMENT_DEBOUNCE_MS);
  }

  function startInputRequest(editor, draft, seq) {
    if (seq !== inputSeq || inputEditor !== editor || !shouldInputTranslate()) return;
    inputState.draft = draft;
    inputState.loading = true;
    inputState.error = '';
    inputState.mode = 'loading';
    renderInputPopover();
    runInputTranslation(editor, draft, seq);
  }

  async function runInputTranslation(editor, draft, seq) {
    if (seq !== inputSeq || editor !== inputEditor || !shouldInputTranslate()) return;
    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: 'YY_TRANSLATE_INPUT',
        text: draft,
        evidence: getEvidence(),
      });
    } catch {
      response = { ok: false, error: { message: '无法连接译域后台，请刷新页面后重试。' } };
    }
    if (seq !== inputSeq || editor !== inputEditor) return;
    // The user may have edited the draft while the request was in flight.
    let current;
    try {
      current = normalizeDraft(readEditorValue(editor));
    } catch {
      return;
    }
    if (current !== draft) return;

    inputState.loading = false;
    if (!response?.ok) {
      inputState.mode = 'error';
      inputState.error = response?.error?.message || '回译失败，请稍后重试。';
      renderInputPopover();
      return;
    }
    const result = {
      translation: String(response.translation || ''),
      alreadyTarget: !!response.alreadyTarget,
      detectedLanguage: response.detectedLanguage || '',
      targetLabel: response.targetLabel || '',
      sourceLanguage: response.sourceLanguage || null,
    };
    inputState.result = result;
    inputState.resultDraft = draft;
    inputState.detectedLanguage = result.detectedLanguage;
    inputState.targetLabel = result.targetLabel || inputState.targetLabel;
    inputState.error = '';

    if (result.alreadyTarget) {
      inputState.mode = 'already';
      inputState.loading = false;
      if (inputState.pendingSubmit) {
        // The draft is already in the page's source language; let the original
        // send action proceed without making the user click "send" twice.
        const pending = inputState.pendingSubmit;
        inputState.pendingSubmit = null;
        overlay.popover.hidden = true;
        resumeOriginalSubmit(pending);
      } else {
        renderInputPopover();
      }
      return;
    }
    if (inputState.pendingSubmit) {
      const pending = inputState.pendingSubmit;
      applyTranslationToInput(editor, draft, result.translation, { confirmSubmit: true, pending });
    } else {
      inputState.mode = 'preview';
      inputState.pendingSubmit = null;
      renderInputPopover();
    }
  }

  // ---- Input event plumbing --------------------------------------------------

  function attachInputListeners() {
    if (helperListenersAttached) return;
    helperListenersAttached = true;
    window.addEventListener('input', (event) => {
      if (programmaticEdit || !shouldInputTranslate()) return;
      const editor = findEditableRoot(event.target);
      if (!editor || !isEligibleEditor(editor)) return;
      if (event.isComposing || inputComposing) return;
      reportEditorCount(false);
      onInputDraftChanged(editor, normalizeDraft(readEditorValue(editor)));
    }, true);
    window.addEventListener('compositionstart', (event) => {
      if (!shouldInputTranslate()) return;
      const editor = findEditableRoot(event.target);
      if (!editor || !isEligibleEditor(editor)) return;
      inputComposing = true;
      if (inputEditor === editor) {
        inputSeq += 1;
        if (inputTimer) {
          clearTimeout(inputTimer);
          inputTimer = null;
        }
        inputState.pendingSubmit = null;
        inputState.loading = false;
        inputState.mode = 'hidden';
        if (overlay) overlay.popover.hidden = true;
      }
    }, true);
    window.addEventListener('compositionend', (event) => {
      if (!shouldInputTranslate()) {
        inputComposing = false;
        return;
      }
      const editor = findEditableRoot(event.target);
      if (!editor || !isEligibleEditor(editor)) {
        inputComposing = false;
        return;
      }
      inputComposing = false;
      onInputDraftChanged(editor, normalizeDraft(readEditorValue(editor)));
    }, true);
    window.addEventListener('focusin', (event) => {
      if (!shouldInputTranslate()) return;
      const editor = findEditableRoot(event.target);
      if (editor && isEligibleEditor(editor)) reportEditorCount(false);
    }, true);
    window.addEventListener('click', onClickCapture, true);
    window.addEventListener('submit', onFormSubmitCapture, true);
    window.addEventListener('keydown', onKeydownCapture, true);
    window.addEventListener('scroll', scheduleInputReposition, true);
    window.addEventListener('resize', scheduleInputReposition, true);
  }

  boot();
})();
