export interface ServerConfig {
  port: number;
  host: string;
  webOrigin: string;
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`SERVER_PORT must be an integer between 1 and 65535, got "${raw}"`);
  }
  return port;
}

/** Reads and validates process configuration once at boot; fails fast on bad values. */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: parsePort(env.SERVER_PORT, 8787),
    host: env.SERVER_HOST ?? '127.0.0.1',
    webOrigin: env.WEB_ORIGIN ?? 'http://localhost:3000',
  };
}
