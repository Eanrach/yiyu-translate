export const CONFIG_KEY = 'yiyu_config_v1';

export const DEFAULT_CONFIG = {
  endpoint: '',
  model: '',
  apiKey: '',
  targetLanguage: 'zh-CN',
  customTarget: '',
  displayMode: 'bilingual', // bilingual | translation
  outputEnabled: true,
  inputEnabled: true,
  autoTranslate: false,
  translationConcurrency: 4,
};

export const PRESETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    endpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openai/gpt-4o-mini',
  },
  {
    id: 'ollama',
    name: 'Ollama 本地',
    endpoint: 'http://localhost:11434/v1/chat/completions',
    model: 'qwen2.5:7b',
  },
];

export function sanitizeConfig(input = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(input && typeof input === 'object' ? input : {}) };
  const rawConcurrency = Number(cfg.translationConcurrency);
  const translationConcurrency = Number.isFinite(rawConcurrency)
    ? Math.max(1, Math.min(8, Math.round(rawConcurrency)))
    : 4;
  return {
    endpoint: typeof cfg.endpoint === 'string' ? cfg.endpoint.trim().slice(0, 2000) : '',
    model: typeof cfg.model === 'string' ? cfg.model.trim().slice(0, 300) : '',
    apiKey: typeof cfg.apiKey === 'string' ? cfg.apiKey.trim().slice(0, 2000) : '',
    targetLanguage: typeof cfg.targetLanguage === 'string' && cfg.targetLanguage ? cfg.targetLanguage.slice(0, 60) : 'zh-CN',
    customTarget: typeof cfg.customTarget === 'string' ? cfg.customTarget.trim().slice(0, 80) : '',
    displayMode: cfg.displayMode === 'translation' ? 'translation' : 'bilingual',
    outputEnabled: cfg.outputEnabled !== false,
    inputEnabled: cfg.inputEnabled !== false,
    autoTranslate: cfg.autoTranslate === true,
    translationConcurrency,
  };
}

export function hasApiConfig(config) {
  return !!(
    config &&
    typeof config.endpoint === 'string' && config.endpoint.trim() &&
    typeof config.model === 'string' && config.model.trim()
  );
}

export function publicConfig(config) {
  const c = sanitizeConfig(config);
  return {
    targetLanguage: c.targetLanguage,
    customTarget: c.customTarget,
    displayMode: c.displayMode,
    outputEnabled: c.outputEnabled,
    inputEnabled: c.inputEnabled,
    autoTranslate: c.autoTranslate,
    configured: hasApiConfig(c),
    endpointHost: hostOf(c.endpoint),
    model: c.model,
  };
}

export function hostOf(raw) {
  try {
    return new URL(raw).host;
  } catch {
    return '';
  }
}
