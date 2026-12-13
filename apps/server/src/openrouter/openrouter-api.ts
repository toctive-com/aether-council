import { readFile } from 'node:fs/promises';

/** The parts of an OpenRouter `/models` entry the catalogue uses. */
export interface OpenRouterModel {
  id: string;
  name?: string;
  context_length?: number | null;
  pricing?: { prompt?: string | null; completion?: string | null };
  supported_parameters?: string[] | null;
  architecture?: { output_modalities?: string[] | null } | null;
}

export type KeyCheck = 'valid' | 'invalid';

/** OpenRouter's account-level endpoints (not chat completions, which the LLM clients own). */
export interface OpenRouterApi {
  /** Whether OpenRouter accepts the key. Throws when OpenRouter cannot be reached. */
  verifyKey(key: string): Promise<KeyCheck>;
  /** Every model OpenRouter lists. Throws when it cannot be reached. */
  listModels(): Promise<OpenRouterModel[]>;
}

const TIMEOUT_MS = 15_000;

export class HttpOpenRouterApi implements OpenRouterApi {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verifyKey(key: string): Promise<KeyCheck> {
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/+$/, '')}/key`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return 'invalid';
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status} to the key check`);
    return 'valid';
  }

  async listModels(): Promise<OpenRouterModel[]> {
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/+$/, '')}/models`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status} to the model list`);
    return modelsFrom(await res.json());
  }
}

/**
 * Offline stand-in (MODELS_FIXTURE): serves a saved `/models` response and accepts any
 * well-formed key without asking OpenRouter. For tests and demos only.
 */
export class FixtureOpenRouterApi implements OpenRouterApi {
  constructor(private readonly path: string) {}

  verifyKey(): Promise<KeyCheck> {
    return Promise.resolve('valid');
  }

  async listModels(): Promise<OpenRouterModel[]> {
    return modelsFrom(JSON.parse(await readFile(this.path, 'utf8')));
  }
}

function modelsFrom(body: unknown): OpenRouterModel[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error('OpenRouter returned an unexpected model list');
  return data.filter(
    (m): m is OpenRouterModel =>
      typeof m === 'object' && m !== null && typeof (m as { id?: unknown }).id === 'string',
  );
}
