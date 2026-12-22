// Canned, deterministic data for the local OpenAI-compatible mock server used
// by the E2E test. These are mock translations, not live model output.

export const BIOMED_PROFILE = {
  origin: {
    siteName: 'Helix Review',
    publisher: 'Helix Review Press',
    sourceType: '学术期刊',
    evidence: '站点名 Helix Review、citation_journal_title 期刊元数据、JSON-LD ScholarlyArticle 与摘要主题一致。',
  },
  pageType: '研究综述',
  domain: { label: '免疫学', path: '医学与生命科学 > 免疫学 > 肠道黏膜免疫' },
  topic: '肠道微生物组如何训练人体免疫系统，并影响疫苗应答与炎症性疾病风险',
  articleTitle: 'How the Gut Microbiome Trains the Human Immune System',
  sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
  register: '学术严谨',
  audience: '免疫学、微生物组与生物医学研究人员',
  summary: '文章综述肠道微生物及其代谢物如何参与免疫细胞发育与功能塑造，并讨论疫苗应答、炎症性肠病等领域的证据与局限。',
  terminology: [
    { source: 'gut microbiome', target: '肠道微生物组', note: '全文统一使用' },
    { source: 'short-chain fatty acids', target: '短链脂肪酸', note: '首次出现可保留缩写 SCFAs' },
    { source: 'immune tolerance', target: '免疫耐受', note: '' },
    { source: 'vaccine responses', target: '疫苗应答', note: '' },
    { source: 'inflammatory bowel disease', target: '炎症性肠病', note: '可括注 IBD' },
  ],
  translationStrategy: '采用免疫学与微生物组领域的规范术语，保持学术语体的严谨、限定与客观性；不要把相关性证据写成因果关系。菌群代谢物、免疫细胞和疾病名称前后统一，首次出现可在括号中保留英文缩写。',
};

export const DOCS_PROFILE = {
  origin: {
    siteName: 'Atlas Engineering Notes',
    publisher: 'Atlas Engineering Notes',
    sourceType: '工程技术博客',
    evidence: '站点名、JSON-LD TechArticle 类型、正文中的 chrome.runtime.onMessage 与 Manifest V3 内容。',
  },
  pageType: '技术教程',
  domain: { label: '浏览器扩展开发', path: '软件工程 > Web 开发 > 浏览器扩展' },
  topic: 'Manifest V3 扩展 Service Worker 的事件监听、消息通信、生命周期与状态持久化',
  articleTitle: 'Building a Resilient Chrome Extension Service Worker',
  sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
  register: '技术说明',
  audience: 'Chrome 扩展开发者与前端工程师',
  summary: '文章介绍如何编写稳健的 Manifest V3 Service Worker，包括顶层监听器注册、异步消息响应、冷启动优化以及使用 storage.session 保存临时状态。',
  terminology: [
    { source: 'service worker', target: 'Service Worker', note: '保留英文技术名称' },
    { source: 'content script', target: '内容脚本', note: '' },
    { source: 'event listener', target: '事件监听器', note: '' },
    { source: 'cold start', target: '冷启动', note: '' },
  ],
  translationStrategy: '采用 Chrome 扩展开发社区通行的中文技术表达；代码、API 名称、方法名和标识符保留原样；句子简洁、准确，避免生硬的逐字直译。',
};

export const CHINESE_PROFILE = {
  origin: {
    siteName: '开放文档示例',
    publisher: '开放文档示例',
    sourceType: '官方技术文档',
    evidence: '中文标题、中文正文与 html lang="zh-CN"。',
  },
  pageType: '产品文档',
  domain: { label: '浏览器扩展开发', path: '软件工程 > Web 开发 > 浏览器扩展' },
  topic: '如何为浏览器扩展编写清晰的中文帮助文档',
  articleTitle: '浏览器扩展开发指南',
  sourceLanguage: { code: 'zh-CN', name: 'Chinese', nameZh: '简体中文' },
  register: '技术说明',
  audience: '中文开发者',
  summary: '一份中文编写示例页面。',
  terminology: [],
  translationStrategy: '使用规范中文技术表达。',
};

export const FEED_PROFILE = {
  contentMode: 'feed',
  origin: {
    siteName: 'Loop',
    publisher: 'Loop',
    sourceType: '社交信息流平台',
    evidence: '页面标题 Home feed · Loop，主体由多个带社区标识、时间与投票/评论按钮的独立帖子卡片组成。',
  },
  pageType: '信息流',
  domain: { label: '多社区信息流', path: '社交平台 > 综合社区信息流' },
  topic: '编程幽默、Chrome 扩展开发、中世纪历史问答与游戏讨论等多个社区的信息流内容',
  articleTitle: 'Loop 首页信息流',
  sourceLanguage: { code: 'en', name: 'English', nameZh: '英语' },
  register: '网络社区口语',
  audience: '各社区的普通用户与开发者',
  summary: '一份混合多个独立社区的首页信息流，帖子主题和语气各不相同。',
  terminology: [],
  translationStrategy: '整体按信息流口语化处理：逐帖结合社区、flair、标题和正文选择自然的中文社区表达，不写成书面文章；保留梗、反讽、缩写和产品/API 名称，事实仍需准确。',
  feed: {
    platform: 'social_feed',
    overallTone: '轻松、自然的网络社区口语，随社区切换语气',
    defaultGuidance: '标题要短而自然，正文像母语用户在社区发帖；保留梗、反讽、缩写与专名，不强行解释，不用新闻稿或说明文口吻。',
    groups: [
      {
        id: 'g1',
        community: 'r/ProgrammerHumor',
        domainLabel: '编程幽默',
        domainPath: '软件工程 > 开发者幽默',
        tone: '轻松、自嘲、玩梗',
        guidance: '标题要短、有网感，像中文程序员社区会转的梗图标题；正文保持短句节奏和冷幽默，不补写解释。',
        terminology: [],
      },
      {
        id: 'g2',
        community: 'r/ChromeExtensions',
        domainLabel: '浏览器扩展开发',
        domainPath: '软件工程 > Web 开发 > 浏览器扩展',
        tone: '开发者之间口语化的技术求助',
        guidance: '保留 API 名与 MV3 等缩写原样，不要写成正式文档；标题像真实求助帖，自然、口语化，把困境和问题讲清楚。',
        terminology: [
          {
            source: 'MV3', type: 'abbreviation', target: 'MV3', officialTarget: 'Manifest V3',
            communityTarget: 'MV3', keepOriginal: true,
            note: 'Chrome 扩展清单规范第三版的社区缩写，不必翻译或强行展开',
            evidence: 'Chrome 开发者文档的正式名称是 Manifest V3，社区通常直接写 MV3',
            confidence: 'high',
          },
          {
            source: 'chrome.runtime.onMessage', type: 'technical_term', target: 'chrome.runtime.onMessage',
            officialTarget: '', communityTarget: '', keepOriginal: true,
            note: 'Chrome Extension API 标识符，必须原样保留', evidence: '这是 API 标识符，不是普通英文短语；翻译会破坏可读性和可搜索性',
            confidence: 'high',
          },
        ],
      },
      {
        id: 'g3',
        community: 'r/AskHistorians',
        domainLabel: '中世纪史',
        domainPath: '历史学 > 欧洲中世纪史',
        tone: '好奇、口语化的历史提问',
        guidance: '保持提问清晰、历史概念准确，但句式要像社区里认真发问的用户，不要写成论文摘要或书面长句。',
        terminology: [],
      },
      {
        id: 'g4',
        community: 'r/gaming',
        domainLabel: '游戏社区',
        domainPath: '电子游戏 > 游戏讨论与玩家社区',
        tone: '玩家口语、吐槽、玩梗',
        guidance: '用中文玩家熟悉的说法；标题短促有情绪，保留吐槽感，不要写成游戏新闻。',
        terminology: [
          {
            source: 'GG', type: 'community_slang', target: 'GG', officialTarget: '', communityTarget: 'GG',
            keepOriginal: true, note: '游戏社区常用结束语，可直接保留', evidence: '中文游戏社区普遍直接使用 GG，不译成“好游戏”',
            confidence: 'high',
          },
          {
            source: 'nerf', type: 'community_slang', target: '削弱', officialTarget: '', communityTarget: '削弱 / 砍',
            keepOriginal: false, note: '游戏更新语境，指下调角色或武器数值', evidence: '中文游戏社区常用“削弱”或“砍”表达 nerf',
            confidence: 'high',
          },
          {
            source: 'main', type: 'community_slang', target: '本命', officialTarget: '', communityTarget: '本命 / 主玩',
            keepOriginal: false, note: '玩家最常用或最擅长的角色/英雄', evidence: '中文玩家社区常用“本命”或“本命英雄”',
            confidence: 'medium',
          },
        ],
      },
    ],
  },
};

export const COMMENTS = new Map([
  [
    '这项研究对疫苗研发很有启发，期待后续临床试验。',
    'This study offers useful insights for vaccine development. I look forward to the follow-up clinical trials.',
  ],
  [
    '这个结果很有意思，能重复验证吗？',
    'This is an interesting result. Can it be replicated?',
  ],
  [
    '感谢分享，肠道菌群和免疫系统的关系确实值得深入研究。',
    'Thanks for sharing. The relationship between the gut microbiome and the immune system certainly deserves closer study.',
  ],
]);

// Keyed by the exact plain text of each translation block (whitespace-normalised).
export const BIOMED_ZH = new Map([
  ['IMMUNOLOGY · REVIEW', '免疫学 · 综述'],
  ['How the Gut Microbiome Trains the Human Immune System', '肠道微生物组如何训练人体免疫系统'],
  ['Trillions of microbes quietly shape the cells that defend us. A new review asks how far that influence reaches — and what it could mean for medicine.', '数万亿微生物在悄然塑造着守护我们的细胞。一篇新综述探讨这种影响究竟能延伸多远，以及它对医学意味着什么。'],
  ['By Maya Collins · March 12, 2026 · 6 min read', '作者：Maya Collins · 2026年3月12日 · 阅读约 6 分钟'],
  ['Illustration: Helix Review · The intestinal wall is home to a vast community of immune cells.', '插图：Helix Review · 肠壁中栖息着一个庞大的免疫细胞群落。'],
  ['The trillions of microbes living in the human gut do more than break down food. They also run a lifelong training programme for the immune system, teaching it to tolerate harmless organisms while staying ready to confront pathogens.', '生活在人体肠道中的数万亿微生物不只负责分解食物。它们还为免疫系统开展一场终身训练，教会它容忍无害的微生物，同时随时准备迎战病原体。'],
  ['In a review published this week in Helix Review of Biomedical Science, immunologist Maya Collins and colleagues examine how microbial metabolites, surface molecules and tiny pieces of bacterial RNA shape the development of immune cells from early life through adulthood.', '在本周发表于《Helix Review of Biomedical Science》的一篇综述中，免疫学家 Maya Collins 及其同事探讨了微生物代谢物、表面分子和细菌 RNA 微小片段如何影响免疫细胞从生命早期到成年期的发育。'],
  ['A classroom inside the gut', '肠道里的一间课堂'],
  ['The gut wall contains the body’s largest collection of immune cells. Some of these cells are born in the bone marrow and travel to the intestine, where they learn to distinguish friendly residents from dangerous invaders.', '肠壁拥有人体内数量最多的免疫细胞。其中一些细胞诞生于骨髓，随后迁移至肠道，在那里学会区分友好的常驻微生物与危险的入侵者。'],
  ['Short-chain fatty acids such as butyrate appear to be central to that education. Produced when bacteria ferment dietary fibre, these molecules reach immune cells through the bloodstream and influence which genes are switched on.', '丁酸等短链脂肪酸似乎是这一“教育”过程的核心。细菌发酵膳食纤维时会产生这些分子，它们通过血流到达免疫细胞，并影响哪些基因被开启。'],
  ['“The microbiome is not a passive tenant,” the authors write. “It is an active participant in immune development.”', '“微生物组并不是被动的房客，”作者写道，“它是免疫发育的积极参与者。”'],
  ['From mechanism to medicine', '从机制到医学'],
  ['The review links differences in gut microbiome composition to variation in vaccine responses and to the risk of inflammatory bowel disease, allergy and metabolic disorders. Yet the authors caution that most evidence remains associative rather than causal.', '这篇综述将肠道微生物组构成的差异与疫苗应答的个体差异联系起来，并讨论了其与炎症性肠病、过敏和代谢紊乱风险的关系。不过作者提醒，目前多数证据仍属于相关性，而非因果关系。'],
  ['Microbial diversity is lower in many people with inflammatory bowel disease.', '许多炎症性肠病患者的微生物多样性较低。'],
  ['Antibiotic exposure in early life may alter the trajectory of immune maturation.', '生命早期使用抗生素可能改变免疫系统成熟的轨迹。'],
  ['Fibre-rich diets increase the production of short-chain fatty acids.', '富含膳食纤维的饮食会增加短链脂肪酸的生成。'],
  ['Figure 1. Microbial metabolites influence immune cell signalling. Bars are schematic, not to scale.', '图 1. 微生物代谢物影响免疫细胞信号传导。柱形仅为示意，不按比例绘制。'],
  ['Open questions', '尚待解答的问题'],
  ['Scientists still need to determine which microbial signals are essential, how they act at the molecular level and whether targeting the microbiome can reliably improve health outcomes. Clinical trials now underway may begin to answer those questions.', '科学家仍需确定哪些微生物信号至关重要、它们在分子层面如何发挥作用，以及靶向微生物组能否可靠地改善健康结局。目前正在开展的临床试验或许会开始回答这些问题。'],
  ['For now, the review argues for treating the gut microbiome as a central component of immunology rather than a peripheral curiosity.', '目前，这篇综述主张把肠道微生物组视为免疫学的核心组成部分，而非边缘性的研究趣闻。'],
  ['Links Through Translation', '经由翻译保留链接'],
  ['full guide', '完整指南'],
  ['FAQ', '常见问题'],
  ['Read the full guide and the FAQ before continuing.', '继续之前，请先阅读完整指南和常见问题。'],
  ['Start with this guide', '从这份指南开始'],
  ['Filtering Examples', '过滤示例'],
  ['This paragraph is ordinary prose, so it should still be translated as a complete sentence.', '这一段是普通正文，所以仍应作为完整句子翻译。'],
  ['Use chrome.storage.local to keep the API key on this device; the extension never sends that key to web pages.', '使用 chrome.storage.local 将 API key 保存在本机；扩展绝不会把该密钥发送给网页。'],
  ['The release page at https://example.test/releases lists the archives for every published version.', 'https://example.test/releases 这个发布页面列出了每个已发布版本的压缩包。'],
  ['Download the archive from https://example.test/releases before continuing with the longer setup steps.', '请在继续后续较长的设置步骤之前，从 https://example.test/releases 下载压缩包。'],
  ['Season Three PvP Gear Feedback Megathread', '第三赛季 PvP 装备反馈集中讨论帖'],
  ['What Changed in the Eclipse PTR Campaign', 'Eclipse PTR 活动有哪些变化'],
  ['The New Epic Battleground Needs A Rating Requirement', '新的史诗战场需要加入评级要求'],
  ['Why Does The Dungeon Finder Still Ignore Healers?', '为什么地下城查找器仍然忽视治疗者？'],
  ['Field Notes From the Community', '来自社区的实地笔记'],
  ['These short dispatches were available when the page first loaded.', '这些简短报道在页面首次加载时就已经存在。'],
  ['Why the New PvP Season Needs Clearer Rewards', '为什么新的 PvP 赛季需要更清晰的奖励说明'],
  ['Players need a predictable path to the gear they earn from a season.', '玩家需要一条可预期的路径，来获得赛季奖励的装备。'],
  ['A lightweight helper that keeps your browser session alive during long-running tasks.', '一个轻量级助手，可在长时间任务期间保持浏览器会话活跃。'],
]);

export const DOCS_ZH = new Map([
  ['ENGINEERING · BROWSER PLATFORMS', '工程 · 浏览器平台'],
  ['Building a Resilient Chrome Extension Service Worker', '构建稳健的 Chrome 扩展 Service Worker'],
  ['A practical guide to message handling, state, and lifecycle events in Manifest V3 service workers.', 'Manifest V3 Service Worker 中消息处理、状态与生命周期事件的实用指南。'],
  ['By Daniel Okafor · Updated April 2, 2026 · 8 min read', '作者：Daniel Okafor · 更新于 2026年4月2日 · 阅读约 8 分钟'],
  ['A Manifest V3 service worker is event-driven: Chrome can stop it whenever it becomes idle. Treat it as a short-lived coordinator, not as a place to keep authoritative application state.', 'Manifest V3 的 Service Worker 是事件驱动的：一旦空闲，Chrome 就可能将其停止。请把它当作短生命周期的协调者，而不是保存权威应用状态的地方。'],
  ['Register listeners at the top level', '在顶层注册监听器'],
  ['Always register event listeners synchronously at the top level of the worker. If a listener is added inside an asynchronous callback, Chrome may never wake the worker when that event arrives.', '始终在 Worker 顶层同步注册事件监听器。如果把监听器放在异步回调里注册，事件到来时 Chrome 可能永远不会唤醒 Worker。'],
  ['For asynchronous work, return true from the listener and call sendResponse when the promise settles. Store the API key only in the background worker, never in a content script.', '对于异步工作，请在监听器中返回 true，并在 Promise 完成后调用 sendResponse。API Key 只能保存在后台 Worker 中，绝不能放入内容脚本。'],
  ['background worker', '后台 Worker'],
  ['Keep startup fast', '保持快速启动'],
  ['Move rarely used logic behind dynamic import() and cache the result. A cold start should do only the work needed to answer the event that woke the worker.', '把不常用的逻辑移到动态 import() 之后，并缓存结果。冷启动只应完成响应唤醒事件所需的最小工作。'],
  ['Validate every message before acting on it.', '处理任何消息之前先校验它。'],
  ['Use chrome.storage.session for per-tab state that does not need to survive a browser restart.', '对于无需跨浏览器重启保留的按标签页状态，请使用 chrome.storage.session。'],
  ['Rule of thumb: if losing an in-memory variable would corrupt the user’s data, persist it before sending a response.', '经验法则：如果丢失某个内存变量会破坏用户数据，请在发送响应之前将其持久化。'],
  ['The best service worker code is unsurprising. It listens for a small set of events, does bounded work, and leaves durable state in storage.', '最好的 Service Worker 代码从不令人意外：它监听少量事件，完成有边界的任务，并把持久状态保存在存储中。'],
  ['“A good API should be easy to use and hard to misuse.”', '“好的 API 应当易于使用，难以误用。”'],
  ['From the community', '来自社区的声音'],
  ['I tried this approach in my own extension and the result was much better than expected.', '我在自己的扩展里试过这个办法，效果比预期好得多。'],
]);

export const FEED_ZH = new Map([
  ['When the code works on the first try', '代码一次跑通时'],
  ['No errors. No warnings. Just vibes.', '零报错，零警告，全靠感觉。'],
  ['MV3 service worker keeps dying — is chrome.runtime.onMessage the fix?', 'MV3 的 Service Worker 老是挂掉——问题出在 chrome.runtime.onMessage？'],
  ['My listener works in dev but chrome.runtime.onMessage does nothing after the worker wakes up. Anyone else hit this in MV3?', '开发时监听器还好好的，可 Worker 一被唤醒，chrome.runtime.onMessage 就毫无反应。还有谁在 MV3 里踩过这个坑？'],
  ['How did medieval cities actually handle their waste?', '中世纪的城市到底是怎么处理垃圾的？'],
  ['I often read that medieval streets were rivers of sewage, but how did towns really deal with waste?', '总听人说中世纪的街道满是污水，可当时的城镇究竟是怎么处理废弃物的？'],
  ['GG, that patch ruined my main — devs please buff', 'GG，这个补丁直接把我本命削废了——策划求加强'],
  ['RIP my build. I finally got the combo down and now the nerf hammer arrives.', '我的套路彻底没了。连招刚练熟，削弱补丁就砸下来了。'],
  ['Why does CSS align everything except the thing I want?', '为什么 CSS 什么都对得齐，偏偏对不齐我想要的那个？'],
  ['I spent two hours centering a div and it still refuses to cooperate.', '我花了两个小时居中一个 div，它还是死活不配合。'],
]);

export function normalizeMockKey(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function mockTranslation(text, { technical = false } = {}) {
  const key = normalizeMockKey(text);
  const dict = technical ? DOCS_ZH : BIOMED_ZH;
  if (dict.has(key)) return dict.get(key);
  for (const [source, translated] of dict) {
    if (normalizeMockKey(source) === key) return translated;
  }
  return `【模拟译文】${text}`;
}
