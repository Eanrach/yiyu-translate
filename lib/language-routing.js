// Local-only language routing helpers.
//
// The browser's built-in CLD (`chrome.i18n.detectLanguage`) is wrapped in the
// background worker. These pure helpers interpret its output so an obviously
// same-language page never needs an analyst LLM call, while mixed pages can
// still send their foreign-language fragments to translation.

import { languageKey } from './languages.js';

export function normalizeDetectedLanguages(result) {
  if (!result || !Array.isArray(result.languages)) return null;
  const languages = result.languages
    .map((item) => ({
      code: String(item?.language || '').trim(),
      key: languageKey(item?.language),
      percentage: Number(item?.percentage) || 0,
    }))
    .filter((item) => item.code && item.key && item.percentage > 0)
    .sort((a, b) => b.percentage - a.percentage);
  if (!languages.length) return null;
  return { isReliable: result.isReliable === true, languages, top: languages[0] };
}

function ensureNormalized(detection) {
  if (detection && Array.isArray(detection.languages)
    && detection.languages[0] && Object.prototype.hasOwnProperty.call(detection.languages[0], 'key')) {
    return detection;
  }
  return normalizeDetectedLanguages(detection);
}

/** Pick the page-level language from CLD output and the html lang heuristic. */
export function choosePrimaryLanguage(detection, hintCode) {
  const det = ensureNormalized(detection);
  const hint = String(hintCode || '').trim();
  const hintKey = languageKey(hint);
  if (det?.isReliable && det.top && det.top.percentage >= 45) {
    return { code: det.top.code, key: det.top.key, source: 'cld', percentage: det.top.percentage };
  }
  if (hintKey) return { code: hint, key: hintKey, source: 'hint', percentage: 0 };
  if (det?.top && det.top.percentage >= 70) {
    return { code: det.top.code, key: det.top.key, source: 'cld-low-confidence', percentage: det.top.percentage };
  }
  return null;
}

export function targetKeyFor(target) {
  if (!target) return '';
  return languageKey(target.isCustom ? target.name : target.code);
}

const LATIN_TARGETS = new Set(['en', 'fr', 'de', 'es', 'pt', 'it', 'id', 'tr', 'vi']);
const SCRIPT_TARGETS = {
  ru: 'cyrillic', ar: 'arabic', th: 'thai', ko: 'hangul',
};

export function scriptCounts(text) {
  const counts = {
    han: 0, kana: 0, hangul: 0, cyrillic: 0, arabic: 0, thai: 0,
    hebrew: 0, greek: 0, devanagari: 0, latin: 0, other: 0, letters: 0,
  };
  for (const ch of Array.from(String(text || ''))) {
    if (!/\p{L}/u.test(ch)) continue;
    counts.letters += 1;
    const cp = ch.codePointAt(0);
    if ((cp >= 0x3400 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff)) counts.han += 1;
    else if (cp >= 0x3040 && cp <= 0x30ff) counts.kana += 1;
    else if (cp >= 0xac00 && cp <= 0xd7af) counts.hangul += 1;
    else if (cp >= 0x0400 && cp <= 0x04ff) counts.cyrillic += 1;
    else if (cp >= 0x0600 && cp <= 0x06ff) counts.arabic += 1;
    else if (cp >= 0x0e00 && cp <= 0x0e7f) counts.thai += 1;
    else if (cp >= 0x0590 && cp <= 0x05ff) counts.hebrew += 1;
    else if (cp >= 0x0370 && cp <= 0x03ff) counts.greek += 1;
    else if (cp >= 0x0900 && cp <= 0x097f) counts.devanagari += 1;
    else if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a)
      || (cp >= 0x00c0 && cp <= 0x024f)) counts.latin += 1;
    else counts.other += 1;
  }
  return counts;
}

function foreignScriptForTarget(counts, targetKey) {
  if (targetKey === 'zh-hans' || targetKey === 'zh-hant') {
    // A Chinese sentence often contains language endonyms or product names in
    // other scripts ("简体中文、English、日本語、Русский…"). If Han is clearly
    // the dominant script, these names do not make the whole block foreign.
    if (counts.han >= 4 && counts.han >= counts.latin * 0.15
      && counts.kana <= counts.han * 0.12 && counts.hangul <= counts.han * 0.3) return false;
    if (counts.kana >= 2 && counts.kana > counts.han * 0.12) return true;
    if (counts.hangul >= 2 && counts.hangul > counts.han * 0.3) return true;
    if (counts.cyrillic >= 3 || counts.arabic >= 3 || counts.thai >= 3) return true;
    return counts.han < 2 && counts.latin >= 3;
  }
  if (targetKey === 'ja') {
    if (counts.kana >= 1) return false;
    if (counts.hangul >= 2 || counts.cyrillic >= 3 || counts.arabic >= 3 || counts.thai >= 3) return true;
    return counts.latin >= 3 && counts.han < 2;
  }
  if (targetKey === 'ko') {
    if (counts.hangul >= 1) return false;
    return counts.latin >= 3 || counts.kana >= 2 || counts.han >= 2;
  }
  if (SCRIPT_TARGETS[targetKey]) {
    const script = SCRIPT_TARGETS[targetKey];
    if (counts[script] >= 2) return false;
    return counts.latin >= 3 || counts.han >= 2 || counts.hangul >= 2 || counts.kana >= 2;
  }
  if (LATIN_TARGETS.has(targetKey)) {
    const nonLatin = counts.han + counts.kana + counts.hangul + counts.cyrillic
      + counts.arabic + counts.thai + counts.hebrew + counts.greek + counts.devanagari;
    return nonLatin >= 2 && nonLatin > counts.latin * 0.35;
  }
  return false;
}

/**
 * Decide whether a block still needs translation for this target language.
 * This is a per-block check and does not depend on the page-level primary
 * language: mixed pages (for example GitHub's English UI with Chinese repo
 * descriptions) must still skip the blocks that are already in the target
 * language while keeping the foreign ones. Uses reliable CLD output first and
 * conservative script checks as a fallback, so foreign comments are not
 * silently dropped.
 */
export function blockNeedsTranslation(text, detection, targetKey, primaryIsTarget = true) {
  if (!targetKey) return true;
  const det = ensureNormalized(detection);
  const counts = scriptCounts(text);
  if (!counts.letters) return false;
  if (det?.isReliable && det.top) {
    const targetPct = det.languages
      .filter((item) => item.key === targetKey)
      .reduce((sum, item) => sum + item.percentage, 0);
    if (det.top.key === targetKey && det.top.percentage >= 60) return false;
    if (targetPct >= 68) return false;
    if (det.top.key !== targetKey && det.top.percentage >= 55) return true;
  } else if (det?.top) {
    const targetPct = det.languages
      .filter((item) => item.key === targetKey)
      .reduce((sum, item) => sum + item.percentage, 0);
    if (det.top.key !== targetKey && det.top.percentage >= 70 && targetPct < 25) return true;
    if (targetPct >= 75) return false;
  }
  const detTop = det?.top;
  const targetPct = det ? det.languages
    .filter((item) => item.key === targetKey)
    .reduce((sum, item) => sum + item.percentage, 0) : 0;
  if (detTop && detTop.key !== targetKey && detTop.percentage >= 65 && targetPct < 35) return true;
  if (targetPct >= 75) return false;
  if (foreignScriptForTarget(counts, targetKey)) return true;
  // Scripts look like the target. For Latin-script targets, short target
  // sentences are often marked unreliable by CLD; do not double-translate them.
  return false;
}
