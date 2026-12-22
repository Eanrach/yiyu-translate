// Target languages offered in the popup, plus helpers shared by background and tests.

export const TARGET_LANGUAGES = [
  { code: 'zh-CN', name: '简体中文', english: 'Simplified Chinese' },
  { code: 'zh-TW', name: '繁體中文', english: 'Traditional Chinese' },
  { code: 'en', name: 'English', english: 'English' },
  { code: 'ja', name: '日本語', english: 'Japanese' },
  { code: 'ko', name: '한국어', english: 'Korean' },
  { code: 'fr', name: 'Français', english: 'French' },
  { code: 'de', name: 'Deutsch', english: 'German' },
  { code: 'es', name: 'Español', english: 'Spanish' },
  { code: 'pt', name: 'Português', english: 'Portuguese' },
  { code: 'it', name: 'Italiano', english: 'Italian' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
  { code: 'ar', name: 'العربية', english: 'Arabic' },
  { code: 'vi', name: 'Tiếng Việt', english: 'Vietnamese' },
  { code: 'th', name: 'ไทย', english: 'Thai' },
  { code: 'id', name: 'Bahasa Indonesia', english: 'Indonesian' },
  { code: 'tr', name: 'Türkçe', english: 'Turkish' },
];

export function languageKey(code) {
  const c = String(code || '').trim().toLowerCase().replace(/_/g, '-');
  if (!c || c === 'und' || c === 'unknown' || c === 'auto') return '';
  if (c === 'zh' || c === 'zh-cn' || c === 'zh-sg' || c === 'zh-hans' || c.startsWith('zh-hans-')) {
    return 'zh-hans';
  }
  if (c === 'zh-tw' || c === 'zh-hk' || c === 'zh-mo' || c === 'zh-hant' || c.startsWith('zh-hant-')) {
    return 'zh-hant';
  }
  return c.split('-')[0];
}

export function resolveTarget(config) {
  if (config && config.targetLanguage === '__custom__') {
    const custom = String(config.customTarget || '').trim();
    return { code: 'custom', name: custom, english: custom, isCustom: true };
  }
  const found = TARGET_LANGUAGES.find((lang) => lang.code === config?.targetLanguage);
  return found || TARGET_LANGUAGES[0];
}

export function targetPromptName(target) {
  if (!target || !target.name) return '';
  if (target.isCustom || target.english === target.name) return target.name;
  return `${target.name}（${target.english}）`;
}

export function isSameLanguage(target, sourceCode) {
  if (!target || !sourceCode) return false;
  const sourceKey = languageKey(sourceCode);
  if (!sourceKey) return false;
  if (target.isCustom) return sourceKey === languageKey(target.name);
  return sourceKey === languageKey(target.code);
}

// Lightweight, dependency-free language hint. The analyst LLM makes the final call;
// this only provides a prior, demonstrates the likely page language in the UI, and
// supports the heuristic fallback when a model does not return valid JSON.
export function guessLanguage({ langAttr = '', text = '' } = {}) {
  const attr = String(langAttr || '').trim().toLowerCase().replace(/_/g, '-');
  const attrKey = languageKey(attr);
  const sample = String(text || '').slice(0, 6000);
  const counts = {
    han: (sample.match(/[\u3400-\u9fff]/g) || []).length,
    kana: (sample.match(/[\u3040-\u30ff]/g) || []).length,
    hangul: (sample.match(/[\uac00-\ud7af]/g) || []).length,
    cyrillic: (sample.match(/[\u0400-\u04ff]/g) || []).length,
    arabic: (sample.match(/[\u0600-\u06ff]/g) || []).length,
    latin: (sample.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length,
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total < 12) {
    return { code: attrKey || '', guess: attrKey ? 'attribute' : 'unknown', confidence: 'low' };
  }
  const ratio = (n) => n / total;
  let guess = '';
  if (ratio(counts.kana) > 0.08) guess = 'ja';
  else if (ratio(counts.hangul) > 0.25) guess = 'ko';
  else if (ratio(counts.han) > 0.35) guess = 'zh';
  else if (ratio(counts.cyrillic) > 0.35) guess = 'ru';
  else if (ratio(counts.arabic) > 0.35) guess = 'ar';
  else if (ratio(counts.latin) > 0.35) {
    const lower = ' ' + sample.toLowerCase().replace(/[^a-zà-ÿ' ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    const enHits = [' the ', ' and ', ' of ', ' to ', ' is ', ' in ', ' that ', ' for ', ' with ', ' this ', ' are ', ' you ', ' it ', ' on ', ' as ']
      .filter((w) => lower.includes(w)).length;
    if (attrKey === 'en' || enHits >= 2) guess = 'en';
    else if (/\b(le|la|les|des|une|est|dans|pour|avec|qui|que)\b/.test(lower)) guess = 'fr';
    else if (/\b(der|die|das|und|ist|nicht|ein|eine|mit|von|den|dem)\b/.test(lower)) guess = 'de';
    else if (/\b(el|la|los|las|que|una|por|para|con|del|es)\b/.test(lower)) guess = 'es';
    else if (/\b(il|lo|gli|che|una|per|con|del|sono|è)\b/.test(lower)) guess = 'it';
    else if (/\b(o|os|as|que|uma|para|com|não|do|da|em)\b/.test(lower)) guess = 'pt';
    else guess = attrKey || 'en';
  }
  const finalCode = guess || attrKey || '';
  const confidence = attrKey && languageKey(attrKey) === languageKey(finalCode) ? 'high' : 'medium';
  return {
    code: finalCode,
    guess: attrKey && languageKey(attrKey) === languageKey(finalCode) ? 'attribute+script' : 'script',
    confidence,
  };
}

export function languageLabel(code) {
  const key = languageKey(code);
  if (!key) return '未知语言';
  if (key === 'zh-hans') return '简体中文';
  if (key === 'zh-hant') return '繁體中文';
  const found = TARGET_LANGUAGES.find((l) => languageKey(l.code) === key);
  return found ? found.name : String(code);
}
