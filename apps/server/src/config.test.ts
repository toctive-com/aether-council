import { describe, expect, it } from 'vitest';
import { loadServerConfig } from './config.js';

describe('loadServerConfig', () => {
  it('applies defaults when nothing is set', () => {
    expect(loadServerConfig({})).toEqual({
      port: 8787,
      host: '127.0.0.1',
      webOrigin: 'http://localhost:3000',
    });
  });

  it('reads overrides from the environment', () => {
    const cfg = loadServerConfig({
      SERVER_PORT: '9000',
      SERVER_HOST: '0.0.0.0',
      WEB_ORIGIN: 'http://x',
    });
    expect(cfg).toEqual({ port: 9000, host: '0.0.0.0', webOrigin: 'http://x' });
  });

  it.each(['abc', '0', '70000', '80.5'])('rejects invalid port %s', (port) => {
    expect(() => loadServerConfig({ SERVER_PORT: port })).toThrow(/SERVER_PORT/);
  });
});
