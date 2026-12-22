import { languageKey, languageLabel, targetPromptName } from './languages.js';

export class ResponseParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ResponseParseError';
    this.code = 'RESPONSE_PARSE';
  }
}

/** Extract the first balanced JSON value from prose, code fences or raw JSON. */
export function extractJsonValue(content) {
  if (typeof content !== 'string' || !content.trim()) {
    throw new ResponseParseError('模型返回了空内容。');
  }
  let text = content.trim().replace(/^\uFEFF/, '');
  const candidates = [text];
  const fenceRe = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(text)) !== null) candidates.push(m[1].trim());
  // Strip a leading/trailing unclosed fence as some providers omit the closing one.
  if (/^```(?:json|JSON)?\s*/i.test(text)) {
    candidates.push(text.replace(/^```(?:json|JSON)?\s*/i, '').replace(/```\s*$/, '').trim());
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Keep trying balanced extraction below.
    }
  }
  const opener = /[\{\[]/g;
  while ((m = opener.exec(text)) !== null) {
    const start = m.index;
    const open = text[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new ResponseParseError('模型返回的内容不是有效 JSON，无法解析。');
}

function str(value, max = 500) {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').trim().slice(0, max);
}

function obj(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeArrayStrings(value, maxItems = 8, maxLen = 300) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => str(v, maxLen)).filter(Boolean).slice(0, maxItems);
}

const TERM_TYPES = new Set([
  'product_name', 'abbreviation', 'proper_noun', 'community_slang',
  'technical_term', 'ambiguous_term', 'term',
]);

/**
 * Normalise a terminology list while preserving the extra "research" fields.
 * Older/simpler model replies using only {source,target,note} remain valid.
 */
function normalizeTerminology(items, maxItems = 12) {
  const out = [];
  if (!Array.isArray(items)) return out;
  for (const item of items) {
    if (out.length >= maxItems) break;
    const t = typeof item === 'string' ? { source: item, target: item } : obj(item);
    const source = str(t.source || t.term || t.original, 160);
    const officialTarget = str(
      t.officialTarget ?? t.official_target ?? t.official ?? t.officialTranslation,
      180,
    );
    const communityTarget = str(
      t.communityTarget ?? t.community_target ?? t.community ?? t.communityTranslation ?? t.slangTarget,
      180,
    );
    const keepOriginal = t.keepOriginal === true || t.keep_original === true
      || t.doNotTranslate === true || t.do_not_translate === true;
    let target = str(
      t.preferredTarget ?? t.preferred_target ?? t.target ?? t.translation ?? t.rendering ?? t.preferred ?? '',
      180,
    );
    if (!target) target = officialTarget || communityTarget || (keepOriginal ? source : '');
    if (!source || !target) continue;
    let type = str(t.type || t.termType || t.term_type, 40).toLowerCase().replace(/[-\s]+/g, '_');
    if (!TERM_TYPES.has(type)) type = 'term';
    let confidence = str(t.confidence, 16).toLowerCase();
    if (!['high', 'medium', 'low'].includes(confidence)) confidence = 'medium';
    if (out.some((x) => x.source.toLowerCase() === source.toLowerCase() && x.target === target)) continue;
    out.push({
      source,
      target,
      type,
      officialTarget,
      communityTarget,
      keepOriginal,
      note: str(t.note || t.notes || t.explanation, 300),
      evidence: str(t.evidence || t.basis || t.reason, 320),
      confidence,
    });
  }
  return out;
}

function normalizeFeedBrief(raw, fallbackPlatform = '') {
  const f = obj(raw);
  const groups = [];
  if (Array.isArray(f.groups)) {
    for (const item of f.groups.slice(0, 24)) {
      const g = obj(item);
      const id = str(g.id, 40);
      if (!id || groups.some((x) => x.id === id)) continue;
      groups.push({
        id,
        community: str(g.community || g.subreddit, 120),
        domainLabel: str(g.domainLabel || g.domain_label || (typeof g.domain === 'string' ? g.domain : ''), 120),
        domainPath: str(g.domainPath || g.domain_path || g.path, 240),
        tone: str(g.tone || g.register, 140),
        guidance: str(g.guidance || g.strategy || g.translationStrategy, 600),
        terminology: normalizeTerminology(g.terminology, 4),
      });
    }
  }
  return {
    platform: str(f.platform || f.platformName, 60) || fallbackPlatform || '',
    overallTone: str(f.overallTone || f.overall_tone || f.tone, 160),
    defaultGuidance: str(f.defaultGuidance || f.default_guidance || f.guidance, 600),
    groups,
  };
}

export function targetIdentity(target) {
  if (!target) return '';
  return target.isCustom ? `custom:${String(target.name || '').toLowerCase()}` : target.code;
}

export function normalizeProfile(raw, { target } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ResponseParseError('页面研判结果不是 JSON 对象。');
  }
  const originRaw = raw.origin;
  const origin = typeof originRaw === 'string' ? { siteName: originRaw } : obj(originRaw);
  const domainRaw = typeof raw.domain === 'string' ? { label: raw.domain } : obj(raw.domain);
  const langRaw = typeof raw.sourceLanguage === 'string'
    ? { code: raw.sourceLanguage, name: raw.sourceLanguage, nameZh: '' }
    : obj(raw.sourceLanguage);
  const siteName = str(origin.siteName || origin.name || raw.siteName, 120);
  const publisher = str(origin.publisher, 160);
  const sourceType = str(origin.sourceType || origin.type, 120);
  const domainLabel = str(domainRaw.label || domainRaw.name || domainRaw.domain, 120);
  const domainPath = str(domainRaw.path || domainRaw.hierarchy || (domainLabel ? domainLabel : ''), 240);
  const articleTitle = str(raw.articleTitle || raw.title, 360);
  const topic = str(raw.topic, 400);
  const domain = domainLabel || domainPath;
  // A useful brief needs at least a title plus either topic or domain. This
  // prevents an unrelated JSON-shaped response from reaching the translator.
  if (!articleTitle || (!topic && !domain)) {
    throw new ResponseParseError('页面研判结果缺少文章标题、主题或领域信息。');
  }
  const langCode = str(langRaw.code, 32).replace(/_/g, '-');
  const langName = str(langRaw.name, 80);
  const langNameZh = str(langRaw.nameZh || langRaw.name_zh, 80);
  const feedRaw = obj(raw.feed);
  const explicitMode = String(raw.contentMode || raw.content_mode || '').toLowerCase();
  const contentMode = explicitMode === 'feed'
    || (!explicitMode && Array.isArray(feedRaw.groups) && feedRaw.groups.length > 0)
    ? 'feed' : 'article';
  const terminology = normalizeTerminology(raw.terminology, contentMode === 'feed' ? 8 : 12);
  const feed = contentMode === 'feed' ? normalizeFeedBrief(feedRaw) : null;
  const profile = {
    contentMode,
    feed,
    origin: {
      siteName: siteName || '未能确定',
      publisher: publisher || '未能确定',
      sourceType: sourceType || '未能确定',
      evidence: str(origin.evidence || origin.basis || raw.sourceEvidence, 500),
    },
    pageType: str(raw.pageType || raw.genre, 120) || '网页',
    domain: { label: domainLabel || domainPath || '未能确定', path: domainPath || domainLabel || '未能确定' },
    topic: topic || domainLabel || '未能确定',
    articleTitle,
    sourceLanguage: {
      code: langCode || 'und',
      name: langName || (langCode && langCode !== 'und' ? langCode : 'Unknown'),
      nameZh: langNameZh || (langCode && langCode !== 'und' ? languageLabel(langCode) : '未知语言'),
    },
    register: str(raw.register || raw.tone, 120) || '中性',
    audience: str(raw.audience || raw.readers, 200),
    summary: str(raw.summary, 700),
    terminology,
    translationStrategy: str(
      raw.translationStrategy || raw.translation_strategy || raw.strategy || raw.guidance,
      1000,
    ),
    heuristic: false,
  };
  if (target) {
    profile.targetKey = targetIdentity(target);
    profile.targetName = targetPromptName(target);
  }
  return profile;
}

export function parseAnalysisResponse(content, { target } = {}) {
  return normalizeProfile(extractJsonValue(content), { target });
}

/**
 * Accepts {"translations":[{"id","text"}]}, a bare array, or an id→text map.
 * Returns a Map; the caller decides how to handle missing ids.
 */
export function parseTranslationsResponse(content) {
  const root = extractJsonValue(content);
  let list = null;
  if (Array.isArray(root)) list = root;
  else if (Array.isArray(root.translations)) list = root.translations;
  else if (Array.isArray(root.items)) list = root.items;
  else if (Array.isArray(root.data)) list = root.data;
  else if (root.translations && typeof root.translations === 'object') {
    list = Object.entries(root.translations).map(([id, text]) => ({ id, text }));
  }
  const map = new Map();
  if (list) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'string' ? item.id.trim() : typeof item.id === 'number' ? String(item.id) : '';
      let text = item.text ?? item.translation ?? item.translated ?? item.target ?? item.content;
      if (typeof text !== 'string' || !text.trim() || !id) continue;
      if (!map.has(id)) map.set(id, text.trim());
    }
  } else if (root && typeof root === 'object') {
    for (const [id, text] of Object.entries(root)) {
      if (typeof text === 'string' && text.trim()) map.set(id, text.trim());
    }
  }
  if (!map.size) throw new ResponseParseError('模型返回的翻译 JSON 中没有可用的译文。');
  return map;
}

export function parseCommentResponse(content) {
  let root;
  try {
    root = extractJsonValue(content);
  } catch (error) {
    // Single plain-text answers are salvageable for a one-field input helper.
    const raw = typeof content === 'string' ? content.trim() : '';
    if (raw && !/[{}\[\]]/.test(raw)) {
      return { translation: raw, alreadyTarget: false, detectedLanguage: '' };
    }
    throw error;
  }
  if (typeof root === 'string') return { translation: root.trim(), alreadyTarget: false, detectedLanguage: '' };
  const translationRaw = root?.translation ?? root?.translated ?? root?.text;
  if (typeof translationRaw !== 'string' || !translationRaw.trim()) {
    throw new ResponseParseError('评论回译结果缺少 translation 字段。');
  }
  return {
    translation: translationRaw.trim(),
    alreadyTarget: root?.alreadyTarget === true || root?.already_target === true,
    detectedLanguage: str(root?.detectedLanguage || root?.detected_language, 80),
  };
}

const DOMAIN_RULES = [
  {
    id: 'biomedical',
    label: '医学与生命科学',
    path: '医学与生命科学 > 生物医学',
    strategy: '采用医学与生命科学领域通行的术语；区分疾病、药物、适应证与终点指标，保留基因/蛋白命名与试验编号，不加入医疗建议。',
    words: ['microbiome', 'immune', 'immunity', 'clinical', 'patient', 'disease', 'tumor', 'tumour', 'cancer', 'gene', 'protein', 'cell', 'therapy', 'vaccine', 'antibody', 'drug', 'diagnosis', 'symptom', 'gut bacteria', '医学', '疾病', '临床', '患者', '免疫', '基因', '肿瘤', '细胞', '药物', '治疗', '疫苗'],
  },
  {
    id: 'software',
    label: '软件与 Web 开发',
    path: '软件工程 > Web 开发 > 前端与浏览器',
    strategy: '使用开发者社区通行的技术术语和表达；代码、CLI 命令、API 名称、参数与标识符保留原样；中文译文应自然、简洁，避免生硬的逐字直译。',
    words: ['javascript', 'typescript', 'python', 'software', 'developer', 'programming', 'function', 'browser', 'extension', 'chrome', 'react', 'api', 'database', 'server', 'framework', 'code', 'git', 'docker', 'algorithm', '软件', '开发', '编程', '代码', '前端', '后端', '浏览器', '扩展', '数据库', '接口'],
  },
  {
    id: 'ai',
    label: '人工智能与机器学习',
    path: '计算机科学 > 人工智能 > 机器学习',
    strategy: '使用人工智能领域通行术语；模型名、指标、数据集名和缩写保留原文；区分训练、推理、微调、对齐等概念，避免泛化改写。',
    words: ['artificial intelligence', 'machine learning', 'neural', 'transformer', 'language model', 'llm', 'large language model', 'deep learning', 'token', 'embedding', 'fine-tuning', 'benchmark', '人工智能', '机器学习', '神经网络', '大模型', '深度学习', '语言模型', '微调', '提示词'],
  },
  {
    id: 'law',
    label: '法律',
    path: '法律 > 法律实务',
    strategy: '使用目标语言法域通行的法律术语；保持条件、义务、限定语与引用严谨；法规名、案号、当事人名和定义术语保持一致，不擅自解释或给出法律意见。',
    words: ['court', 'legal', 'statute', 'regulation', 'contract', 'plaintiff', 'defendant', 'jurisdiction', 'liable', 'liability', 'attorney', 'law', '法律', '法院', '法规', '合同', '条款', '判决', '原告', '被告', '责任'],
  },
  {
    id: 'finance',
    label: '金融与商业',
    path: '经济学 > 金融与投资',
    strategy: '使用金融领域通行术语；准确区分收入、利润、现金流等概念，保留数字、货币、股票代码和时间口径，不添加投资建议。',
    words: ['investment', 'investor', 'market', 'stock', 'equity', 'bond', 'bank', 'interest rate', 'inflation', 'earnings', 'revenue', 'profit', 'valuation', 'portfolio', 'finance', '金融', '投资', '股票', '基金', '银行', '利率', '通胀', '财报', '营收', '利润', '估值'],
  },
  {
    id: 'physics',
    label: '物理与自然科学',
    path: '自然科学 > 物理与材料',
    strategy: '使用自然科学领域通行术语；准确保留单位、符号、公式变量、实验条件与数值精度，保持学术语体的严谨和克制。',
    words: ['quantum', 'particle', 'physics', 'molecule', 'atom', 'energy', 'experiment', 'hypothesis', 'temperature', 'chemical', 'material', '物理', '粒子', '量子', '分子', '原子', '能量', '实验', '化学', '材料'],
  },
  {
    id: 'social',
    label: '社会科学',
    path: '社会科学 > 社会学与政治学',
    strategy: '使用社会科学通行概念与术语；保持论证的限定与因果强度，区分相关与因果，保留引文、样本与研究方法的准确表述。',
    words: ['society', 'social', 'political', 'policy', 'government', 'election', 'democracy', 'survey', 'sociology', 'anthropology', '社会', '政治', '政策', '政府', '选举', '民主', '调查', '社会学'],
  },
  {
    id: 'humanities',
    label: '人文与文学',
    path: '人文艺术 > 文学与思想',
    strategy: '优先保留原文的语体、意象、修辞与节奏；引文和哲学术语采用学界通行译法，避免把文学性表达处理成干瘪的说明文。',
    words: ['literature', 'novel', 'poem', 'poetry', 'philosophy', 'history', 'author', 'narrative', 'essay', 'fiction', '文学', '小说', '诗歌', '哲学', '历史', '叙事', '散文'],
  },
  {
    id: 'business',
    label: '商业与营销',
    path: '商业 > 市场营销与管理',
    strategy: '使用商业与营销领域自然、有说服力的表达；保留品牌名、产品名、数据和承诺的准确边界，不夸大原文，不添加营销话术。',
    words: ['marketing', 'brand', 'customer', 'strategy', 'business', 'product', 'sales', 'startup', 'campaign', '营销', '品牌', '客户', '战略', '商业', '产品', '销售', '创业'],
  },
  {
    id: 'education',
    label: '教育',
    path: '教育学 > 教学与学习',
    strategy: '使用教育学通行表达；保留课程名、评估指标与引用，保持教学指导的清晰、准确与可读性。',
    words: ['education', 'student', 'teacher', 'learning', 'curriculum', 'school', 'university', 'pedagogy', '教育', '学生', '教师', '学习', '课程', '学校', '大学'],
  },
];

function pickDomain(text) {
  const lower = ` ${String(text || '').toLowerCase()} `;
  let best = null;
  let bestScore = 0;
  for (const rule of DOMAIN_RULES) {
    let score = 0;
    for (const word of rule.words) {
      const idx = lower.indexOf(word.toLowerCase());
      if (idx >= 0) score += 1 + Math.min(word.length, 16) / 20;
    }
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return bestScore >= 1 ? best : null;
}

/** Local fallback used only if the analyst model repeatedly returns unusable output. */
export function buildHeuristicProfile(evidence, target) {
  const siteName = str(evidence?.site?.name || evidence?.site?.applicationName || evidence?.host, 120) || '未能确定';
  const title = str(evidence?.titles?.h1 || evidence?.titles?.ogTitle || evidence?.titles?.documentTitle, 360);
  const description = str(evidence?.meta?.description, 500);
  const excerpt = str(evidence?.excerpt, 1500);
  const corpus = [
    title,
    str(evidence?.titles?.ogTitle, 300),
    description,
    ...(Array.isArray(evidence?.headings) ? evidence.headings.slice(0, 12) : []),
    excerpt,
  ].join(' ');
  const rule = pickDomain(corpus);
  const heurLang = evidence?.language || {};
  const code = str(heurLang.code, 32) || 'und';
  const langName = code !== 'und' ? (languageLabel(code) || code) : 'Unknown';
  const pageType = /article|blog|news/i.test(String(evidence?.meta?.ogType || '')) || evidence?.meta?.jsonLdTypes?.length
    ? '文章'
    : '网页';
  const detectedFeed = evidence?.feed?.isFeed === true;
  const profile = {
    contentMode: detectedFeed ? 'feed' : 'article',
    feed: null,
    origin: {
      siteName,
      publisher: str(evidence?.site?.publisher || evidence?.site?.name, 160) || siteName,
      sourceType: '未能确定（本地规则画像）',
      evidence: `依据站点元数据与域名 ${evidence?.host || ''} 的本地规则研判；模型研判未返回有效 JSON。`,
    },
    pageType,
    domain: {
      label: rule ? rule.label : '通用',
      path: rule ? rule.path : '通用 > 综合内容',
    },
    topic: title || '未能确定',
    articleTitle: title || '未能确定',
    sourceLanguage: {
      code,
      name: langName === 'Unknown' ? 'Unknown' : (langName === code ? code : langName),
      nameZh: code === 'und' ? '未知语言' : languageLabel(code),
    },
    register: '中性',
    audience: '一般读者',
    summary: description || excerpt.slice(0, 260) || '未能生成摘要。',
    terminology: [],
    translationStrategy: rule
      ? rule.strategy
      : '依据页面主题与上下文准确翻译；保留专有名词、数字、代码与引用，术语保持前后一致，避免脱离语境的直译。',
    heuristic: true,
  };
  if (detectedFeed) {
    const feedItems = Array.isArray(evidence.feed.items) ? evidence.feed.items : [];
    profile.pageType = '信息流';
    profile.register = '网络社区口语';
    profile.articleTitle = `${siteName} 信息流`;
    profile.topic = '多个社区/账号的信息流帖子（本地规则画像，未逐帖细分）';
    profile.summary = description || '模型未返回有效 JSON，已使用本地规则画像。';
    profile.translationStrategy = '信息流模式：逐帖按社区语气翻译，译文自然、口语化、简洁；保留梗、反讽、缩写、emoji 与社区名称，不写成书面说明文；事实和专业术语仍需准确。';
    profile.feed = {
      platform: str(evidence.feed.platform, 60) || 'social_feed',
      overallTone: '网络社区口语',
      defaultGuidance: '按帖子口头语境翻译，像目标语言社区用户自然写出的内容；不硬译梗和缩写，不确定时保留原文。',
      groups: feedItems.slice(0, 24).map((g) => ({
        id: str(g.id, 40),
        community: str(g.community, 120),
        domainLabel: '',
        domainPath: '',
        tone: '网络社区口语',
        guidance: '',
        terminology: [],
      })).filter((g) => g.id),
    };
  }
  if (target) {
    profile.targetKey = targetIdentity(target);
    profile.targetName = targetPromptName(target);
  }
  return profile;
}

export { languageKey };
