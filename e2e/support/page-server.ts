// Serves the pages the E2E sessions link to, so link reading is tested without the internet.
// The E2E API server runs with WEB_FETCH_ALLOW_PRIVATE=true, since these live on localhost.
import { createServer } from 'node:http';

/** The port sources.spec.ts links to (kept in step by hand: importing this starts the server). */
const PAGE_SERVER_PORT = 8798;

const PAGES: Record<string, { type: string; body: string }> = {
  '/health': { type: 'text/plain', body: 'ok' },
  '/guide': {
    type: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Launch security guide</title></head><body>
<nav>Home · Docs · Pricing</nav>
<article><h1>Launch security guide</h1>
<p>Enable multi-factor authentication for every admin account before the launch date.</p>
<p>Review single sign-on settings with the identity team two weeks ahead.</p></article>
<footer>© Example</footer></body></html>`,
  },
  '/checklist': {
    type: 'text/plain; charset=utf-8',
    body: 'Rollback plan: keep the previous release ready to restore within ten minutes.',
  },
};

createServer((req, res) => {
  const page = PAGES[new URL(req.url ?? '/', 'http://x').pathname];
  if (!page) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': page.type }).end(page.body);
}).listen(PAGE_SERVER_PORT);
