import { z } from 'zod';

export const DEFAULT_DATABASE_URL = 'postgres://aether:aether@localhost:5442/aether';

const port = (name: string, fallback: number) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') return fallback;
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1 || value > 65_535) {
        ctx.addIssue({
          code: 'custom',
          message: `${name} must be an integer between 1 and 65535, got "${raw}"`,
        });
        return z.NEVER;
      }
      return value;
    });

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((raw) =>
      raw === undefined || raw === '' ? fallback : raw === 'true' || raw === '1',
    );

const positiveNumber = (name: string, fallback: number, { allowZero = false } = {}) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') return fallback;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
        ctx.addIssue({
          code: 'custom',
          message: `${name} must be a ${allowZero ? 'non-negative' : 'positive'} number, got "${raw}"`,
        });
        return z.NEVER;
      }
      return value;
    });

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? null : v.trim()));

/** Defaults when LLM_PROVIDER=anthropic and no models are configured. */
export const ANTHROPIC_DEFAULT_MODELS = {
  council: 'claude-opus-5-5',
  subAgent: 'claude-haiku-5-5',
} as const;

const EnvSchema = z
  .object({
    SERVER_PORT: port('SERVER_PORT', 8787),
    SERVER_HOST: z.string().min(1).default('127.0.0.1'),
    /** Browser origins allowed to call the API (CORS, CSRF check); comma-separated. */
    WEB_ORIGIN: z
      .string()
      .default('http://localhost:3000')
      .transform((raw, ctx) => {
        const origins = raw
          .split(',')
          .map((o) => o.trim().replace(/\/+$/, ''))
          .filter(Boolean);
        if (origins.length === 0 || !origins.every((o) => /^https?:\/\/[^/\s]+$/.test(o))) {
          ctx.addIssue({
            code: 'custom',
            message: `WEB_ORIGIN must be one or more comma-separated http(s) origins, got "${raw}"`,
          });
          return z.NEVER;
        }
        return origins;
      }),
    DATABASE_URL: z
      .string()
      .default(DEFAULT_DATABASE_URL)
      .refine((v) => /^postgres(ql)?:\/\//.test(v), 'DATABASE_URL must be a postgres:// URL'),
    AUTO_MIGRATE: bool(true),
    /** Whether new accounts can be created; turn off to close registration. */
    SIGNUP_ENABLED: bool(true),
    /**
     * Encrypts users' saved OpenRouter keys. Without it, keys cannot be saved. Changing it
     * makes saved keys unreadable (users re-enter them).
     */
    AUTH_SECRET: z
      .string()
      .optional()
      .transform((raw, ctx) => {
        const value = raw?.trim() ?? '';
        if (value === '') return null;
        if (value.length < 32) {
          ctx.addIssue({
            code: 'custom',
            message: 'AUTH_SECRET must be at least 32 characters (try `openssl rand -base64 48`)',
          });
          return z.NEVER;
        }
        return value;
      }),
    /**
     * Let signed-in users without their own key use the server's LLM_PROVIDER settings
     * (the operator pays). Off by default: on a public site anyone could spend the key.
     */
    PLATFORM_KEY_FOR_USERS: bool(false),
    /** A saved OpenRouter /models response to serve instead of calling OpenRouter (tests). */
    MODELS_FIXTURE: optionalString,
    /**
     * Proxy hops in front of the API whose X-Forwarded-For entries are trusted, so login
     * throttling sees client IPs. `true` = 1 (the bundled web proxy, which forwards the
     * header the edge proxy set). Trusting more hops than exist lets clients spoof their IP.
     */
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((raw, ctx) => {
        const value = raw?.trim().toLowerCase() ?? '';
        if (value === '' || value === 'false') return 0;
        if (value === 'true') return 1;
        const hops = Number(value);
        if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
          ctx.addIssue({
            code: 'custom',
            message: `TRUST_PROXY must be true, false or a hop count (0-10), got "${raw}"`,
          });
          return z.NEVER;
        }
        return hops;
      }),
    /** Read the pages behind links users send (signed-in sessions only). */
    LINK_READING: bool(true),
    /**
     * Let link reading reach loopback and private-network addresses. Only for local development
     * and tests: on a server it would let users probe the server's own network.
     */
    WEB_FETCH_ALLOW_PRIVATE: bool(false),
    LLM_PROVIDER: z.enum(['mock', 'openrouter', 'openai', 'anthropic', 'gemini']).default('mock'),
    TIMING_SCALE: positiveNumber('TIMING_SCALE', 1, { allowZero: true }),
    SESSION_IDLE_TIMEOUT_MINUTES: positiveNumber('SESSION_IDLE_TIMEOUT_MINUTES', 120),
    COUNCIL_CONCURRENCY: positiveNumber('COUNCIL_CONCURRENCY', 4),
    SUBAGENT_CONCURRENCY: positiveNumber('SUBAGENT_CONCURRENCY', 8),
    COUNCIL_MODEL: optionalString,
    SUBAGENT_MODEL: optionalString,
    LLM_REPLAY: bool(false),
    /** Fresh tokens the Head of Council may spend per session, apart from the members' budget. */
    HEAD_TOKEN_BUDGET: positiveNumber('HEAD_TOKEN_BUDGET', 60_000),
    /** "auto" (default) scales with council size; a number is a fixed cap per session. */
    SESSION_TOKEN_BUDGET: z
      .string()
      .optional()
      .transform((raw, ctx): number | 'auto' => {
        if (raw === undefined || raw.trim() === '' || raw.trim().toLowerCase() === 'auto')
          return 'auto';
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0) {
          ctx.addIssue({
            code: 'custom',
            message: `SESSION_TOKEN_BUDGET must be "auto" or a positive number, got "${raw}"`,
          });
          return z.NEVER;
        }
        return value;
      }),
    /**
     * Unset or empty = not sent, so the provider uses its default. Several current models
     * (recent Claude and reasoning models) reject a temperature, and OpenRouter's
     * `require_parameters` routing then finds no endpoint at all.
     */
    LLM_TEMPERATURE: z
      .string()
      .optional()
      .transform((raw, ctx) => {
        if (raw === undefined || raw.trim() === '') return null;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 2) {
          ctx.addIssue({
            code: 'custom',
            message: `LLM_TEMPERATURE must be between 0 and 2, got "${raw}"`,
          });
          return z.NEVER;
        }
        return value;
      }),
    OPENROUTER_API_KEY: optionalString,
    OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1'),
    OPENROUTER_APP_NAME: z.string().default('AetherCouncil'),
    OPENAI_API_KEY: optionalString,
    OPENAI_BASE_URL: optionalString,
    ANTHROPIC_API_KEY: optionalString,
    GEMINI_API_KEY: optionalString,
  })
  .superRefine((e, ctx) => {
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    const models = (provider: string) => {
      need(e.COUNCIL_MODEL !== null, 'COUNCIL_MODEL', `is required for LLM_PROVIDER=${provider}`);
      need(e.SUBAGENT_MODEL !== null, 'SUBAGENT_MODEL', `is required for LLM_PROVIDER=${provider}`);
    };
    switch (e.LLM_PROVIDER) {
      case 'openrouter':
        need(
          e.OPENROUTER_API_KEY !== null,
          'OPENROUTER_API_KEY',
          'is required for LLM_PROVIDER=openrouter',
        );
        models('openrouter');
        break;
      case 'openai':
        need(
          e.OPENAI_API_KEY !== null || e.OPENAI_BASE_URL !== null,
          'OPENAI_API_KEY',
          'is required for LLM_PROVIDER=openai unless OPENAI_BASE_URL points at a local server',
        );
        models('openai');
        break;
      case 'gemini':
        need(e.GEMINI_API_KEY !== null, 'GEMINI_API_KEY', 'is required for LLM_PROVIDER=gemini');
        models('gemini');
        break;
      default:
        break; // mock needs nothing; anthropic resolves credentials like the SDK and has default models
    }
  });

export type LlmProviderKind = 'mock' | 'openrouter' | 'openai' | 'anthropic' | 'gemini';

export interface LlmConfig {
  provider: LlmProviderKind;
  /** Resolved models; null only for the mock provider. */
  councilModel: string | null;
  subAgentModel: string | null;
  /** Serve responses only from the cache; a miss is an error (reproducible re-runs, CI). */
  replay: boolean;
  /** Fresh (uncached) input + output tokens one session may spend. */
  /** Fresh tokens per session: a fixed number, or `auto` to scale with council size. */
  sessionTokenBudget: number | 'auto';
  /** Fresh tokens the Head of Council may spend per session (its own budget). */
  headTokenBudget: number;
  /** Sampling temperature; null = not sent (the provider's default). */
  temperature: number | null;
  openrouter: { apiKey: string | null; baseUrl: string; appName: string };
  openai: { apiKey: string | null; baseUrl: string | null };
  /** null = let the Anthropic SDK resolve credentials (env, `ant auth login` profile). */
  anthropic: { apiKey: string | null };
  gemini: { apiKey: string | null };
}

export interface ServerConfig {
  port: number;
  host: string;
  /** The first allowed origin; links and defaults use it. */
  webOrigin: string;
  /** Every allowed browser origin (CORS and the CSRF Origin check). */
  webOrigins: string[];
  databaseUrl: string;
  /** Run pending migrations on boot (local convenience; disable for managed deploys). */
  autoMigrate: boolean;
  llm: LlmConfig;
  /** How signed-in users reach models (see modules/llm-access). */
  userLlm: {
    /** Users without a key of their own may use the server's provider settings. */
    platformForUsers: boolean;
    /** Offline stand-in for OpenRouter's model list. */
    modelsFixture: string | null;
  };
  auth: {
    signupEnabled: boolean;
    /** Encrypts saved user keys; null = keys cannot be saved. */
    secret: string | null;
    /** Trusted proxy hops (0 = use the socket address). */
    trustProxy: number;
    /** Session cookies are `Secure` whenever the web origin is https. */
    secureCookies: boolean;
  };
  /** Multiplies every pacing delay; 0 makes sessions run instantly (tests, E2E). */
  timingScale: number;
  sessionIdleTimeoutMs: number;
  /** Engine calls in flight per session: council turns drafted ahead, and sub-agent runs. */
  concurrency: { council: number; subAgents: number };
  /** Reading the user's links (see web/link-reader.ts). */
  web: { linkReading: boolean; allowPrivate: boolean };
}

/** Reads and validates process configuration once at boot; fails fast with every problem listed. */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `- ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid server configuration:\n${problems.join('\n')}`);
  }
  const e = parsed.data;
  return {
    port: e.SERVER_PORT,
    host: e.SERVER_HOST,
    webOrigin: e.WEB_ORIGIN[0]!,
    webOrigins: e.WEB_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    autoMigrate: e.AUTO_MIGRATE,
    llm: {
      provider: e.LLM_PROVIDER,
      councilModel:
        e.COUNCIL_MODEL ??
        (e.LLM_PROVIDER === 'anthropic' ? ANTHROPIC_DEFAULT_MODELS.council : null),
      subAgentModel:
        e.SUBAGENT_MODEL ??
        (e.LLM_PROVIDER === 'anthropic' ? ANTHROPIC_DEFAULT_MODELS.subAgent : null),
      replay: e.LLM_REPLAY,
      sessionTokenBudget: e.SESSION_TOKEN_BUDGET,
      headTokenBudget: e.HEAD_TOKEN_BUDGET,
      temperature: e.LLM_TEMPERATURE,
      openrouter: {
        apiKey: e.OPENROUTER_API_KEY,
        baseUrl: e.OPENROUTER_BASE_URL,
        appName: e.OPENROUTER_APP_NAME,
      },
      openai: { apiKey: e.OPENAI_API_KEY, baseUrl: e.OPENAI_BASE_URL },
      anthropic: { apiKey: e.ANTHROPIC_API_KEY },
      gemini: { apiKey: e.GEMINI_API_KEY },
    },
    userLlm: {
      platformForUsers: e.PLATFORM_KEY_FOR_USERS,
      modelsFixture: e.MODELS_FIXTURE,
    },
    auth: {
      signupEnabled: e.SIGNUP_ENABLED,
      secret: e.AUTH_SECRET,
      trustProxy: e.TRUST_PROXY,
      secureCookies: e.WEB_ORIGIN.every((o) => o.startsWith('https://')),
    },
    web: { linkReading: e.LINK_READING, allowPrivate: e.WEB_FETCH_ALLOW_PRIVATE },
    timingScale: e.TIMING_SCALE,
    sessionIdleTimeoutMs: e.SESSION_IDLE_TIMEOUT_MINUTES * 60_000,
    concurrency: {
      council: Math.max(1, Math.floor(e.COUNCIL_CONCURRENCY)),
      subAgents: Math.max(1, Math.floor(e.SUBAGENT_CONCURRENCY)),
    },
  };
}
