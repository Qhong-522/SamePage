import type { AiHealthStatus, AiMode, AiSearchHit, BookFormat } from '../types';

export interface AiClientSettings {
  bridgeUrl: string;
  model: string;
  token: string;
  enableWebSearch: boolean;
}

export interface StreamCodexChatRequest {
  mode: AiMode;
  prompt: string;
  book: {
    title: string;
    author: string;
    format: BookFormat;
  };
  locationLabel?: string;
  contextText?: string;
  selectedQuote?: string;
  imageDataUrl?: string;
  searchHits?: Array<{ locationLabel: string; snippet: string }>;
  notesSummary?: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export const DEFAULT_LOCAL_BRIDGE_URL = 'http://127.0.0.1:4177';
export const DEV_MIDDLEWARE_BRIDGE_PATH = '/__samepage_codex';

export function resolveBridgeBaseUrl(configuredUrl: string): string {
  const trimmed = configuredUrl.trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  return import.meta.env.DEV ? DEV_MIDDLEWARE_BRIDGE_PATH : DEFAULT_LOCAL_BRIDGE_URL;
}

export function buildStartBridgeCommand(): string {
  if (typeof window === 'undefined') return 'npm run ai';
  const { origin, hostname } = window.location;
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  return isLoopback ? 'npm run ai' : `npm run ai -- --allow-origin ${origin}`;
}

function buildAuthHeaders(token: string): Record<string, string> {
  const trimmed = token.trim();
  if (!trimmed) return {};
  return { 'X-SamePage-Token': trimmed };
}

export async function checkCodexHealth(settings: AiClientSettings): Promise<AiHealthStatus> {
  const base = resolveBridgeBaseUrl(settings.bridgeUrl);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      headers: buildAuthHeaders(settings.token),
      signal: controller.signal,
    });
    if (!res.ok) {
      let msg = `桥接服务返回 HTTP ${res.status}`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // Ignore parse error.
      }
      return { state: 'offline', endpoint: base, error: msg };
    }
    const data = (await res.json()) as {
      available?: boolean;
      version?: string | null;
      binary?: string;
      authRequired?: boolean;
      error?: string;
    };
    if (!data.available) {
      return {
        state: 'unavailable',
        endpoint: base,
        binary: data.binary,
        error: data.error || '桥接服务已运行，但未检测到本地 codex CLI。',
      };
    }
    return {
      state: 'ready',
      endpoint: base,
      version: data.version || 'codex',
      binary: data.binary,
      authRequired: Boolean(data.authRequired),
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      state: 'offline',
      endpoint: base,
      error: isAbort
        ? '检测本地 Codex 桥接服务超时。'
        : '尚未连接到本地 Codex 桥接服务。',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function streamCodexChat(params: {
  settings: AiClientSettings;
  request: StreamCodexChatRequest;
  signal: AbortSignal;
  onStatus: (text: string) => void;
  onDelta: (delta: string) => void;
  onReplace: (fullText: string) => void;
}): Promise<string> {
  const { settings, request, signal, onStatus, onDelta, onReplace } = params;
  const base = resolveBridgeBaseUrl(settings.bridgeUrl);

  let res: Response;
  try {
    res = await fetch(`${base}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...buildAuthHeaders(settings.token),
      },
      body: JSON.stringify({
        ...request,
        model: settings.model.trim() || undefined,
        enableWebSearch: settings.enableWebSearch,
      }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      `无法连接到本地 Codex 服务（${base}）。请确认本地已启动服务（${buildStartBridgeCommand()}）。`,
    );
  }

  if (!res.ok) {
    let reason = `请求失败（HTTP ${res.status}）`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) reason = data.error;
    } catch {
      // Ignore parse error.
    }
    throw new Error(reason);
  }

  if (!res.body) {
    throw new Error('浏览器未返回流式响应内容。');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let assembled = '';
  let streamError: string | null = null;
  let doneReceived = false;

  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    let payload: { text?: string; message?: string };
    try {
      payload = JSON.parse(dataLines.join('\n')) as { text?: string; message?: string };
    } catch {
      return;
    }

    if (eventName === 'status' && payload.text) {
      onStatus(payload.text);
    } else if (eventName === 'delta' && payload.text) {
      assembled += payload.text;
      onDelta(payload.text);
    } else if (eventName === 'replace' && typeof payload.text === 'string') {
      assembled = payload.text;
      onReplace(payload.text);
    } else if (eventName === 'done') {
      doneReceived = true;
      if (typeof payload.text === 'string' && payload.text) {
        assembled = payload.text;
        onReplace(payload.text);
      }
    } else if (eventName === 'error') {
      streamError = payload.message || '本地 Codex 返回错误。';
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';
      for (const block of parts) {
        if (block.trim()) dispatchBlock(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      dispatchBlock(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!doneReceived && !assembled.trim()) {
    throw new Error('与本地 Codex 的连接提前结束，未收到完整回复。');
  }
  return assembled.trim();
}

/**
 * Extracts compact keyword terms from a user query for fast local full-book search.
 */
export function extractSearchKeywords(rawQuery: string): string[] {
  const quoted: string[] = [];
  const stripped = rawQuery.replace(/[“"《「『]([^”"》」』]{1,30})[”"》」』]/g, (_, inner: string) => {
    const clean = inner.trim();
    if (clean) quoted.push(clean);
    return ' ';
  });

  const filler =
    /(?:请问|请帮我|帮我|帮忙|查一下|查询|查找|搜索|搜一下|找一下|找出|书里|书中|本书|全文|哪里|哪一页|哪一章|提到|提及|出现|讲了|说了|关于|什么意思|是什么意思|是谁|介绍一下|解释一下|解释|出处|以及|或者|还有|与|和|跟|或|的|了|吗|呢|啊|吧|一下)/g;
  const cleaned = stripped
    .replace(filler, ' ')
    .replace(/[，。！？、；：:,.!?()（）[\]{}—\-…]/g, ' ')
    .trim();

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const unique: string[] = [];
  for (const term of [...quoted, ...tokens]) {
    const key = term.toLowerCase();
    if (!unique.some((u) => u.toLowerCase() === key)) {
      unique.push(term);
    }
    if (unique.length >= 4) break;
  }

  if (unique.length === 0) {
    const fallback = cleaned.replace(/\s+/g, '').trim();
    if (fallback.length >= 1) unique.push(fallback.slice(0, 24));
  }
  return unique;
}

export function buildSnippetAround(text: string, matchIndex: number, matchLength: number, radius = 115): string {
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(text.length, matchIndex + matchLength + radius);
  const core = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${core}${end < text.length ? '…' : ''}`;
}

export function findFirstKeywordMatch(
  text: string,
  keywords: string[],
): { index: number; length: number; term: string } | null {
  const lower = text.toLowerCase();
  let best: { index: number; length: number; term: string } | null = null;
  for (const term of keywords) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (!best || idx < best.index)) {
      best = { index: idx, length: term.length, term };
    }
  }
  return best;
}

export function toWireSearchHits(hits: AiSearchHit[]) {
  return hits.map((h) => ({
    locationLabel: h.locationLabel,
    snippet: h.snippet,
  }));
}
