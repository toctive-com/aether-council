import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebLinkReader } from './link-reader.js';
import { pageText, UnreadablePageError } from './page-text.js';
import { isPublicAddress, safeFetch } from './safe-fetch.js';

let server: Server;
let base: string;

const ARTICLE = `<!doctype html><html><head><title>Market report 2026</title>
<meta name="description" content="Demand keeps growing."></head>
<body><nav><a href="/">Home</a> <a href="/about">About</a></nav>
<header>Site banner</header>
<article><h1>Market report</h1><p>Demand grew <b>12%</b> last year.</p>
<p>Prices fell in the second half.</p><ul><li>North: up</li><li>South: flat</li></ul>
<script>track()</script><p hidden>secret</p>
<table><tr><th>Region</th><th>Share</th></tr><tr><td>North</td><td>60%</td></tr></table>
<p>${'Long enough body text. '.repeat(20)}</p></article>
<footer>Copyright</footer></body></html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/article') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(ARTICLE);
    } else if (path === '/gzip') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
      res.end(gzipSync('Compressed notes.'));
    } else if (path === '/redirect') {
      res.writeHead(302, { location: '/article' });
      res.end();
    } else if (path === '/loop') {
      res.writeHead(301, { location: '/loop' });
      res.end();
    } else if (path === '/missing') {
      res.writeHead(404);
      res.end('nope');
    } else if (path === '/pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end('%PDF-1.7');
    } else if (path === '/big') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(5000));
    } else if (path === '/slow') {
      setTimeout(() => res.end('late'), 2000);
    } else if (path === '/latin1') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        Buffer.from(
          '<html><head><meta charset="iso-8859-1"><title>Caf\xe9</title></head><body><p>Cr\xe8me</p></body></html>',
          'latin1',
        ),
      );
    } else if (path === '/spa') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><head><title>App</title></head><body><div id="root"></div></body></html>');
    } else {
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const local = { allowPrivate: true } as const;

describe('isPublicAddress', () => {
  it('accepts public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '93.184.216.34'])
      expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('refuses private, loopback, link-local, metadata and reserved addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '0:0:0:0:0:ffff:a9fe:a9fe',
      '2002:7f00:1::',
      'not-an-ip',
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
  });
});

describe('safeFetch', () => {
  it('refuses private addresses unless allowed, and literal IPs too', async () => {
    await expect(safeFetch(`${base}/article`)).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
    await expect(safeFetch('http://[::1]/')).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
  });

  it('refuses a public name that resolves to a private address (and checks every answer)', async () => {
    const resolve = () =>
      Promise.resolve([
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ]);
    await expect(safeFetch('https://example.com/', { resolve })).rejects.toMatchObject({
      code: 'BLOCKED_ADDRESS',
    });
  });

  it('refuses other schemes and credentials', async () => {
    await expect(safeFetch('file:///etc/passwd')).rejects.toMatchObject({ code: 'INVALID_URL' });
    await expect(safeFetch('https://a:b@example.com/')).rejects.toMatchObject({
      code: 'INVALID_URL',
    });
  });

  it('follows redirects, checking each hop', async () => {
    const page = await safeFetch(`${base}/redirect`, local);
    expect(page.url).toBe(`${base}/article`);
    expect(page.contentType).toBe('text/html');
    expect(page.charset).toBe('utf-8');
    await expect(safeFetch(`${base}/loop`, { ...local, maxRedirects: 2 })).rejects.toMatchObject({
      code: 'TOO_MANY_REDIRECTS',
    });
  });

  it('decompresses, caps the size and reports HTTP errors and timeouts', async () => {
    expect((await safeFetch(`${base}/gzip`, local)).body.toString()).toBe('Compressed notes.');
    const big = await safeFetch(`${base}/big`, { ...local, maxBytes: 1000 });
    expect([big.body.length, big.truncated]).toEqual([1000, true]);
    await expect(safeFetch(`${base}/missing`, local)).rejects.toThrow(/not found \(404\)/);
    await expect(safeFetch(`${base}/slow`, { ...local, timeoutMs: 200 })).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const pending = safeFetch(`${base}/slow`, { ...local, signal: controller.signal });
    controller.abort(new Error('Session closed'));
    await expect(pending).rejects.toThrow('Session closed');
  });
});

describe('pageText', () => {
  it('reads the article and drops navigation, scripts and hidden text', () => {
    const { title, text } = pageText(
      Buffer.from(ARTICLE),
      'text/html',
      'utf-8',
      'https://x.test/a',
    );
    expect(title).toBe('Market report 2026');
    expect(text).toContain('Demand grew 12% last year.');
    expect(text).toContain('- North: up');
    expect(text).toContain('Region | Share');
    expect(text).toContain('North | 60%');
    for (const hidden of ['Home', 'track()', 'secret', 'Site banner', 'Copyright'])
      expect(text).not.toContain(hidden);
  });

  it('decodes the declared charset and reads plain text', () => {
    const latin = Buffer.from(
      '<html><head><meta charset="iso-8859-1"><title>Caf\xe9</title></head><body><p>Cr\xe8me</p></body></html>',
      'latin1',
    );
    expect(pageText(latin, 'text/html', null, 'https://x.test/')).toMatchObject({
      title: 'Café',
      text: 'Crème',
    });
    expect(
      pageText(Buffer.from('a\r\n\r\n\r\nb'), 'text/plain', null, 'https://x.test/notes.txt'),
    ).toEqual({ title: 'notes.txt', text: 'a\n\nb' });
  });

  it('refuses PDFs and binaries with a reason', () => {
    expect(() => pageText(Buffer.from('%PDF'), 'application/pdf', null, 'https://x.test/')).toThrow(
      UnreadablePageError,
    );
    expect(() => pageText(Buffer.from([1, 0, 2]), '', null, 'https://x.test/')).toThrow(
      /binary|octet/,
    );
  });
});

describe('WebLinkReader', () => {
  const reader = new WebLinkReader(local);

  it('reads a page into a title and text', async () => {
    const result = await reader.read(`${base}/article`);
    expect(result.status).toBe('read');
    expect(result.status === 'read' && result.title).toBe('Market report 2026');
  });

  it('turns every failure into a reason for the user', async () => {
    expect(await reader.read(`${base}/missing`)).toEqual({
      status: 'failed',
      error: 'The page was not found (404)',
    });
    expect(await reader.read(`${base}/pdf`)).toMatchObject({ error: /PDF/ });
    expect(await reader.read(`${base}/spa`)).toMatchObject({ error: /no readable text/ });
    expect(await new WebLinkReader().read(`${base}/article`)).toMatchObject({
      error: /private or local network/,
    });
  });

  it('rethrows when the session is closed mid-read', async () => {
    const controller = new AbortController();
    const pending = reader.read(`${base}/slow`, controller.signal);
    controller.abort(new Error('Session closed'));
    await expect(pending).rejects.toThrow('Session closed');
  });
});
