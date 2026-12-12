import { describe, expect, it } from 'vitest';
import { loadServerConfig } from './config.js';

describe('loadServerConfig', () => {
  it('applies local-development defaults when nothing is set', () => {
    expect(loadServerConfig({})).toEqual({
      port: 8787,
      host: '127.0.0.1',
      webOrigin: 'http://localhost:3000',
      databaseUrl: 'postgres://aether:aether@localhost:5442/aether',
      autoMigrate: true,
      llmProvider: 'mock',
      timingScale: 1,
      sessionIdleTimeoutMs: 120 * 60_000,
    });
  });

  it('reads overrides from the environment', () => {
    const cfg = loadServerConfig({
      SERVER_PORT: '9000',
      SERVER_HOST: '0.0.0.0',
      WEB_ORIGIN: 'http://x',
      DATABASE_URL: 'postgresql://u:p@db:5432/x',
      AUTO_MIGRATE: 'false',
      LLM_PROVIDER: 'openrouter',
      TIMING_SCALE: '0',
      SESSION_IDLE_TIMEOUT_MINUTES: '5',
    });
    expect(cfg).toMatchObject({
      port: 9000,
      host: '0.0.0.0',
      databaseUrl: 'postgresql://u:p@db:5432/x',
      autoMigrate: false,
      llmProvider: 'openrouter',
      timingScale: 0,
      sessionIdleTimeoutMs: 300_000,
    });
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
