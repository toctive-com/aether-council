/**
 * Production web server: TanStack Start's SSR fetch handler plus the built client assets,
 * served by srvx. Requests under /api are forwarded to the Nest API (API_INTERNAL_URL), so
 * the browser talks to one origin and the API never needs to be exposed publicly. The
 * proxy streams both ways, which keeps the session SSE stream live.
 *
 * Usage (after `vite build`): node serve.mjs   — env: PORT (3000), HOST (0.0.0.0),
 * API_INTERNAL_URL (http://localhost:8787).
 */
import { fileURLToPath } from 'node:url';
import { serve } from 'srvx';
import { staticMiddleware } from 'srvx/static';
import app from './dist/server/server.js';

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? '0.0.0.0';
const apiOrigin = new URL(process.env.API_INTERNAL_URL ?? 'http://localhost:8787');
const clientDir = fileURLToPath(new URL('./dist/client', import.meta.url));

/** Hop-by-hop headers must not be forwarded by a proxy (RFC 9110 §7.6.1). */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
];

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

async function proxyToApi(request) {
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, apiOrigin);
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  headers.set('x-forwarded-host', incoming.host);
  headers.set('x-forwarded-proto', request.headers.get('x-forwarded-proto') ?? 'https');
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      duplex: hasBody ? 'half' : undefined,
      redirect: 'manual',
      signal: request.signal,
    });
    const responseHeaders = new Headers(upstream.headers);
    for (const name of HOP_BY_HOP) responseHeaders.delete(name);
    // fetch already decoded the body; the original length/encoding no longer apply.
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    console.error(`[proxy] ${request.method} ${target.pathname} failed:`, error);
    return Response.json(
      { statusCode: 502, code: 'API_UNREACHABLE', message: 'The council server is unreachable' },
      { status: 502 },
    );
  }
}

const server = serve({
  port,
  hostname,
  gracefulShutdown: true,
  // Static assets first; anything else falls through to the API proxy or SSR.
  middleware: [staticMiddleware({ dir: clientDir })],
  fetch(request) {
    const { pathname } = new URL(request.url);
    return isApiPath(pathname) ? proxyToApi(request) : app.fetch(request);
  },
});

await server.ready();
console.log(`AetherCouncil web on ${server.url} → API ${apiOrigin.origin}`);
