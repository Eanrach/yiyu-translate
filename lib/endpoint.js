// OpenAI-compatible Chat Completions client. No SDK, no key ever leaves the
// background service worker, and every failure is translated into a useful
// message for the popup.

export class LLMError extends Error {
  constructor(code, message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = 'LLMError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/**
 * Accepts either a full `.../chat/completions` URL or a base URL such as
 * `https://example.com/v1` and returns the full Chat Completions endpoint.
 */
export function normalizeEndpoint(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new LLMError('ENDPOINT_INVALID', '请先填写 API Endpoint。');
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new LLMError('ENDPOINT_INVALID', 'Endpoint 不是有效网址，请检查是否包含 https:// 或 http://。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new LLMError('ENDPOINT_INVALID', 'Endpoint 仅支持 http:// 或 https:// 协议。');
  }
  if (url.username || url.password) {
    throw new LLMError('ENDPOINT_INVALID', 'Endpoint 不能包含用户名或密码，请把凭据填写到 API Key 中。');
  }
  url.hash = '';
  const path = url.pathname.replace(/\/+$/, '');
  if (!/\/chat\/completions$/i.test(path)) {
    url.pathname = `${path}/chat/completions`.replace(/\/{2,}/g, '/');
  } else {
    url.pathname = path;
  }
  return url.toString();
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LLMError('ABORTED', '已取消请求。'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LLMError('ABORTED', '已取消请求。'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function makeTimeoutSignal(outerSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

function providerErrorDetail(data, rawText) {
  if (data && typeof data === 'object') {
    const e = data.error;
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object') {
      if (typeof e.message === 'string') return e.message;
      if (typeof e.detail === 'string') return e.detail;
    }
    if (typeof data.message === 'string') return data.message;
    if (typeof data.detail === 'string') return data.detail;
  }
  if (typeof rawText === 'string' && rawText.trim()) {
    const stripped = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return stripped.slice(0, 240);
  }
  return '';
}

function statusError(status, data, rawText) {
  const detail = providerErrorDetail(data, rawText);
  const prefix = status === 401
    ? '认证失败（HTTP 401）：请检查 API Key 是否正确。'
    : status === 403
      ? '访问被拒绝（HTTP 403）：请检查 Key 的权限或模型访问范围。'
      : status === 404
        ? '端点不存在（HTTP 404）：请检查 Endpoint 是否完整、模型名是否正确。'
        : status === 400
          ? '模型服务拒绝了请求（HTTP 400）：请检查模型名与端点是否为 OpenAI 兼容的 Chat Completions 接口。'
          : status === 429
            ? '请求过于频繁或额度不足（HTTP 429），请稍后重试。'
            : status >= 500
              ? `模型服务暂时不可用（HTTP ${status}），请稍后重试。`
              : `模型服务返回错误（HTTP ${status}）。`;
  return new LLMError(
    status === 401 ? 'AUTH' : status === 429 ? 'RATE_LIMIT' : 'HTTP_ERROR',
    detail ? `${prefix} 服务端信息：${detail}` : prefix,
    { status, retryable: status === 429 || status >= 500 || status === 408 },
  );
}

function extractContent(data) {
  if (!data || typeof data !== 'object') return '';
  const message = data.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') return typeof part.text === 'string' ? part.text : '';
      return '';
    }).join('');
  }
  if (typeof data.output_text === 'string') return data.output_text;
  if (typeof data.message?.content === 'string') return data.message.content;
  return '';
}

async function requestOnce({ endpoint, model, apiKey, messages, timeoutMs, outerSignal, fetchImpl }) {
  const url = normalizeEndpoint(endpoint);
  if (!model || !String(model).trim()) {
    throw new LLMError('MODEL_MISSING', '请先填写模型名称。');
  }
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const timeout = makeTimeoutSignal(outerSignal, timeoutMs);
  let response;
  let rawText = '';
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.trim(), messages, stream: false }),
      signal: timeout.signal,
      cache: 'no-store',
      credentials: 'omit',
    });
    rawText = await response.text();
  } catch (error) {
    if (outerSignal?.aborted) throw new LLMError('ABORTED', '已取消请求。');
    if (timeout.timedOut()) {
      throw new LLMError('TIMEOUT', '模型服务响应超时，请稍后重试或检查 Endpoint 与网络。');
    }
    if (error?.name === 'LLMError') throw error;
    throw new LLMError(
      'NETWORK',
      '无法连接到模型端点：请检查 Endpoint、网络、模型服务是否已启动（本地端点）以及是否允许跨域访问。',
      { retryable: true },
    );
  } finally {
    timeout.dispose();
  }

  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = null;
  }
  if (!response.ok) throw statusError(response.status, data, rawText);
  if (data?.error) {
    const detail = providerErrorDetail(data, rawText);
    throw new LLMError('API_ERROR', `模型服务返回错误：${detail || '未知错误'}`, { status: response.status });
  }
  const content = extractContent(data);
  if (!content || !content.trim()) {
    const reason = data?.choices?.[0]?.finish_reason;
    throw new LLMError(
      'EMPTY_RESPONSE',
      reason === 'length'
        ? '模型输出被截断或为空；请尝试更换模型或缩短输入。'
        : '模型返回了空内容，请检查模型是否支持 Chat Completions 文本输出。',
    );
  }
  return { content, raw: data, finishReason: data?.choices?.[0]?.finish_reason || '' };
}

/**
 * Calls the configured endpoint, with bounded retries for network errors,
 * 408/429 and 5xx. It never retries auth errors or user cancellation.
 */
export async function chatCompletion({
  endpoint,
  model,
  apiKey = '',
  messages,
  timeoutMs = 90_000,
  maxRetries = 2,
  signal,
  fetchImpl = fetch,
} = {}) {
  let attempt = 0;
  // Validate URL up front even before the first fetch (and for friendly errors).
  normalizeEndpoint(endpoint);
  if (!model || !String(model).trim()) {
    throw new LLMError('MODEL_MISSING', '请先填写模型名称。');
  }
  while (true) {
    try {
      return await requestOnce({ endpoint, model, apiKey, messages, timeoutMs, outerSignal: signal, fetchImpl });
    } catch (error) {
      const err = error instanceof LLMError
        ? error
        : new LLMError('UNKNOWN', '模型调用失败，请稍后重试。');
      if (err.code === 'ABORTED' || !err.retryable || attempt >= maxRetries) throw err;
      attempt += 1;
      await sleep(650 * 2 ** (attempt - 1), signal);
    }
  }
}

export function testMessages() {
  return [
    { role: 'system', content: 'You are a connectivity probe. Reply with exactly: OK' },
    { role: 'user', content: 'Ping' },
  ];
}
