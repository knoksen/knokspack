const aiBase = () => window.location.pathname.startsWith('/workspace/knokspack/') ? '/workspace' : '/api/jarlhalla-ai';

export type JarlhallaAiProvider = 'openai' | 'anthropic' | 'ollama';

export interface JarlhallaAiRequest {
  prompt: string;
  mode?: 'chat' | 'wordpress' | 'seo' | 'operations';
  provider?: JarlhallaAiProvider;
  model?: string;
  tone?: string;
  context?: string;
}

export interface JarlhallaAiProviderHealth {
  configured: boolean;
  model: string;
}

export interface JarlhallaAiHealth {
  status: string;
  provider: JarlhallaAiProvider;
  model: string;
  providers: Partial<Record<JarlhallaAiProvider, JarlhallaAiProviderHealth>>;
}

const PROVIDERS = ['openai', 'anthropic', 'ollama'] as const;
const object = (input: unknown): Record<string, unknown> | null =>
  input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
const validModel = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);

/** Configuration only. A legacy local-only workspace may advertise only Ollama. */
export function parseJarlhallaAiHealth(input: unknown): JarlhallaAiHealth {
  const value = object(input);
  const source = object(value?.providers);
  const provider = value?.provider;
  if (!value || value.status !== 'ok' || !source || !PROVIDERS.includes(provider as JarlhallaAiProvider) || !validModel(value.model)) {
    throw new Error('JarlhallaAI configuration status could not be verified.');
  }
  const providers: JarlhallaAiHealth['providers'] = {};
  for (const id of PROVIDERS) {
    if (!(id in source)) continue;
    const item = object(source[id]);
    if (!item || typeof item.configured !== 'boolean' || !validModel(item.model)) {
      throw new Error('JarlhallaAI configuration status could not be verified.');
    }
    providers[id] = { configured: item.configured, model: item.model };
  }
  if (!providers[provider as JarlhallaAiProvider]) throw new Error('JarlhallaAI configuration status could not be verified.');
  return { status: 'ok', provider: provider as JarlhallaAiProvider, model: value.model, providers };
}

export async function getJarlhallaAiHealth(signal?: AbortSignal): Promise<JarlhallaAiHealth> {
  const response = await fetch(`${aiBase()}/health`, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal,
  });

  if (!response.ok) {
    throw new Error(`JarlhallaAI health check failed (${response.status})`);
  }

  return parseJarlhallaAiHealth(await response.json());
}

export const OLLAMA_CHECK_STATES = [
  'model_available', 'model_missing', 'unsupported_configuration', 'upstream_rejected',
  'invalid_response', 'response_too_large', 'timeout', 'network_error',
] as const;
export type OllamaCheckState = typeof OLLAMA_CHECK_STATES[number];
export interface OllamaCheck {
  schemaVersion: 1;
  provider: 'ollama';
  scope: 'model-list';
  status: OllamaCheckState;
  checkedAt: string;
  elapsedMs: number;
  generationTested: false;
}

export function parseOllamaCheck(input: unknown): OllamaCheck {
  const value = object(input);
  const time = value?.checkedAt;
  const elapsed = value?.elapsedMs;
  if (!value || value.schemaVersion !== 1 || value.provider !== 'ollama' || value.scope !== 'model-list'
      || value.generationTested !== false || !OLLAMA_CHECK_STATES.includes(value.status as OllamaCheckState)
      || typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(time)
      || !Number.isFinite(Date.parse(time)) || new Date(time).toISOString().replace('.000Z', 'Z') !== time
      || typeof elapsed !== 'number' || !Number.isSafeInteger(elapsed) || elapsed < 0) {
    throw new Error('Local model check returned an unsupported response.');
  }
  return { schemaVersion: 1, provider: 'ollama', scope: 'model-list',
    status: value.status as OllamaCheckState, checkedAt: time, elapsedMs: elapsed, generationTested: false };
}

// The separate native console has a different API; do not guess a probe URL.
export function supportsOllamaCheck(): boolean {
  return aiBase() === '/api/jarlhalla-ai';
}

export async function checkLocalOllama(signal?: AbortSignal): Promise<OllamaCheck> {
  if (!supportsOllamaCheck()) throw new Error('Local model check is unavailable on this workspace route.');
  const response = await fetch('/api/jarlhalla-ai/ollama/check', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { Accept: 'application/json' }, signal,
  });
  if (!response.ok) throw new Error('Local model check is unavailable. Check the authenticated backend and version.');
  return parseOllamaCheck(await response.json());
}

export async function* streamJarlhallaAi(
  request: JarlhallaAiRequest,
): AsyncGenerator<string, void, unknown> {
  const response = await fetch(`${aiBase()}/chat`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/plain',
    },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    let message = `JarlhallaAI request failed (${response.status})`;
    try {
      const payload = await response.json();
      if (payload?.detail) message = String(payload.detail);
    } catch {
      // Keep the HTTP fallback message.
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error('JarlhallaAI returned an empty response stream.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let receivedText = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        const text = decoder.decode(value, { stream: true });
        if (text) {
          receivedText = true;
          yield text;
        }
      }
    }

    const tail = decoder.decode();
    if (tail) {
      receivedText = true;
      yield tail;
    }
    if (!receivedText) {
      throw new Error('JarlhallaAI returned no text. Check the selected provider; for local Ollama, keep the PC and SSH tunnel running.');
    }
  } finally {
    reader.releaseLock();
  }
}
