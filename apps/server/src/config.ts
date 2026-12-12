import { z } from 'zod';

const DEFAULT_DATABASE_URL = 'postgres://aether:aether@localhost:5442/aether';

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

const EnvSchema = z.object({
  SERVER_PORT: port('SERVER_PORT', 8787),
  SERVER_HOST: z.string().min(1).default('127.0.0.1'),
  WEB_ORIGIN: z.string().min(1).default('http://localhost:3000'),
  DATABASE_URL: z
    .string()
    .default(DEFAULT_DATABASE_URL)
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'DATABASE_URL must be a postgres:// URL'),
  AUTO_MIGRATE: bool(true),
  LLM_PROVIDER: z.enum(['mock', 'openrouter', 'openai', 'anthropic', 'gemini']).default('mock'),
  TIMING_SCALE: positiveNumber('TIMING_SCALE', 1, { allowZero: true }),
  SESSION_IDLE_TIMEOUT_MINUTES: positiveNumber('SESSION_IDLE_TIMEOUT_MINUTES', 120),
});

export interface ServerConfig {
  port: number;
  host: string;
  webOrigin: string;
  databaseUrl: string;
  /** Run pending migrations on boot (local convenience; disable for managed deploys). */
  autoMigrate: boolean;
  llmProvider: 'mock' | 'openrouter' | 'openai' | 'anthropic' | 'gemini';
  /** Multiplies every pacing delay; 0 makes sessions run instantly (tests, E2E). */
  timingScale: number;
  sessionIdleTimeoutMs: number;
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
    webOrigin: e.WEB_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    autoMigrate: e.AUTO_MIGRATE,
    llmProvider: e.LLM_PROVIDER,
    timingScale: e.TIMING_SCALE,
    sessionIdleTimeoutMs: e.SESSION_IDLE_TIMEOUT_MINUTES * 60_000,
  };
}
