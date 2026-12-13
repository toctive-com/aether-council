import { describe, expect, it } from 'vitest';
import { ANTHROPIC_DEFAULT_MODELS, loadServerConfig } from './config.js';

describe('loadServerConfig', () => {
  it('applies local-development defaults when nothing is set', () => {
    const cfg = loadServerConfig({});
    expect(cfg).toMatchObject({
      port: 8787,
      host: '127.0.0.1',
      webOrigin: 'http://localhost:3000',
      databaseUrl: 'postgres://aether:aether@localhost:5442/aether',
      autoMigrate: true,
      timingScale: 1,
      sessionIdleTimeoutMs: 120 * 60_000,
      concurrency: { council: 4, subAgents: 8 },
    });
    expect(cfg.llm).toMatchObject({
      provider: 'mock',
      councilModel: null,
      subAgentModel: null,
      replay: false,
      sessionTokenBudget: 'auto',
      temperature: null,
    });
  });

  it('defaults auth to open signup, no proxy trust and plain-http cookies locally', () => {
    const cfg = loadServerConfig({});
    expect(cfg.webOrigins).toEqual(['http://localhost:3000']);
    expect(cfg.auth).toEqual({
      signupEnabled: true,
      secret: null,
      trustProxy: 0,
      secureCookies: false,
    });
    expect(cfg.userLlm).toEqual({ platformForUsers: false, modelsFixture: null });
  });

  it('accepts several web origins; the first is canonical and https makes cookies Secure', () => {
    const cfg = loadServerConfig({
      WEB_ORIGIN: 'https://a.example.com, https://b.example.com/',
      SIGNUP_ENABLED: 'false',
      TRUST_PROXY: 'true',
    });
    expect(cfg.webOrigin).toBe('https://a.example.com');
    expect(cfg.webOrigins).toEqual(['https://a.example.com', 'https://b.example.com']);
    expect(cfg.auth).toMatchObject({ signupEnabled: false, trustProxy: 1, secureCookies: true });
    expect(loadServerConfig({ TRUST_PROXY: '2' }).auth.trustProxy).toBe(2);
    expect(() => loadServerConfig({ TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY must be/);
  });

  it('reads the key-encryption secret and user model access settings', () => {
    const cfg = loadServerConfig({
      AUTH_SECRET: 's'.repeat(40),
      PLATFORM_KEY_FOR_USERS: 'true',
      MODELS_FIXTURE: '/tmp/models.json',
    });
    expect(cfg.auth.secret).toBe('s'.repeat(40));
    expect(cfg.userLlm).toEqual({ platformForUsers: true, modelsFixture: '/tmp/models.json' });
    expect(() => loadServerConfig({ AUTH_SECRET: 'short' })).toThrow(/at least 32 characters/);
  });

  it('rejects a web origin that is not an origin', () => {
    expect(() => loadServerConfig({ WEB_ORIGIN: 'https://a.example.com/path' })).toThrow(
      /WEB_ORIGIN must be one or more/,
    );
  });

  it('reads server overrides from the environment', () => {
    const cfg = loadServerConfig({
      SERVER_PORT: '9000',
      SERVER_HOST: '0.0.0.0',
      WEB_ORIGIN: 'http://x',
      DATABASE_URL: 'postgresql://u:p@db:5432/x',
      AUTO_MIGRATE: 'false',
      TIMING_SCALE: '0',
      SESSION_IDLE_TIMEOUT_MINUTES: '5',
      COUNCIL_CONCURRENCY: '6',
      SUBAGENT_CONCURRENCY: '16',
    });
    expect(cfg).toMatchObject({
      port: 9000,
      host: '0.0.0.0',
      databaseUrl: 'postgresql://u:p@db:5432/x',
      autoMigrate: false,
      timingScale: 0,
      sessionIdleTimeoutMs: 300_000,
      concurrency: { council: 6, subAgents: 16 },
    });
  });

  it('configures OpenRouter with models, budget, replay and temperature', () => {
    const cfg = loadServerConfig({
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'sk-or-test',
      COUNCIL_MODEL: 'vendor/big-model',
      SUBAGENT_MODEL: 'vendor/small-model',
      LLM_REPLAY: '1',
      SESSION_TOKEN_BUDGET: '50000',
      LLM_TEMPERATURE: '',
    });
    expect(cfg.llm).toMatchObject({
      provider: 'openrouter',
      councilModel: 'vendor/big-model',
      subAgentModel: 'vendor/small-model',
      replay: true,
      sessionTokenBudget: 50_000,
      temperature: null,
      openrouter: {
        apiKey: 'sk-or-test',
        baseUrl: 'https://openrouter.ai/api/v1',
        appName: 'AetherCouncil',
      },
    });
  });

  it.each([
    ['0', 0],
    ['0.7', 0.7],
    ['2', 2],
    ['', null],
    ['  ', null],
  ])('reads LLM_TEMPERATURE=%j as %j', (raw, expected) => {
    expect(loadServerConfig({ LLM_TEMPERATURE: raw }).llm.temperature).toBe(expected);
  });

  it('defaults Anthropic models and lets the SDK resolve credentials', () => {
    const cfg = loadServerConfig({ LLM_PROVIDER: 'anthropic' });
    expect(cfg.llm).toMatchObject({
      councilModel: ANTHROPIC_DEFAULT_MODELS.council,
      subAgentModel: ANTHROPIC_DEFAULT_MODELS.subAgent,
      anthropic: { apiKey: null },
    });
  });

  it('accepts a local OpenAI-compatible server without an API key', () => {
    const cfg = loadServerConfig({
      LLM_PROVIDER: 'openai',
      OPENAI_BASE_URL: 'http://localhost:11434/v1',
      COUNCIL_MODEL: 'llama4',
      SUBAGENT_MODEL: 'llama4',
    });
    expect(cfg.llm.openai).toEqual({ apiKey: null, baseUrl: 'http://localhost:11434/v1' });
  });

  it.each([
    [
      'openrouter without a key or models',
      { LLM_PROVIDER: 'openrouter' },
      /OPENROUTER_API_KEY[\s\S]*COUNCIL_MODEL[\s\S]*SUBAGENT_MODEL/,
    ],
    [
      'openai without a key or base URL',
      { LLM_PROVIDER: 'openai', COUNCIL_MODEL: 'm', SUBAGENT_MODEL: 'm' },
      /OPENAI_API_KEY/,
    ],
    [
      'gemini without a key',
      { LLM_PROVIDER: 'gemini', COUNCIL_MODEL: 'm', SUBAGENT_MODEL: 'm' },
      /GEMINI_API_KEY/,
    ],
    ['an out-of-range temperature', { LLM_TEMPERATURE: '3' }, /LLM_TEMPERATURE/],
    [
      'a non-numeric budget',
      { SESSION_TOKEN_BUDGET: 'lots' },
      /SESSION_TOKEN_BUDGET must be "auto"/,
    ],
  ])('rejects %s', (_, env, message) => {
    expect(() => loadServerConfig(env)).toThrow(message);
  });

  it.each(['abc', '0', '70000', '80.5'])('rejects invalid port %s', (port) => {
    expect(() => loadServerConfig({ SERVER_PORT: port })).toThrow(/SERVER_PORT/);
  });

  it('lists every invalid value at once', () => {
    expect(() =>
      loadServerConfig({ DATABASE_URL: 'mysql://x', LLM_PROVIDER: 'llama', TIMING_SCALE: '-1' }),
    ).toThrow(/DATABASE_URL[\s\S]*LLM_PROVIDER[\s\S]*TIMING_SCALE/);
  });
});
