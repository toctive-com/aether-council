import { parse, type DefaultTreeAdapterTypes } from 'parse5';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

/** What the agents read from a page. */
export interface PageText {
  readonly title: string;
  readonly text: string;
}

/** Thrown for content that is not text the agents can read (images, PDFs, archives…). */
export class UnreadablePageError extends Error {
  override readonly name = 'UnreadablePageError';
}

/** Elements whose content is never prose: code, media, navigation chrome, forms. */
const SKIPPED = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'math',
  'canvas',
  'iframe',
  'object',
  'embed',
  'video',
  'audio',
  'picture',
  'img',
  'map',
  'nav',
  'aside',
  'form',
  'button',
  'select',
  'option',
  'input',
  'textarea',
  'dialog',
  'head',
]);

/** Chrome that is skipped only when the whole body is read (inside an article it is content). */
const BODY_CHROME = new Set(['header', 'footer']);

/** Elements that start a new line of text. */
const BLOCKS = new Set([
  'address',
  'article',
  'blockquote',
  'br',
  'caption',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'tfoot',
  'thead',
  'tr',
  'ul',
]);

/** An article shorter than this is probably a teaser block; the whole body is read instead. */
const MIN_ARTICLE_CHARS = 400;

const PLAIN_TEXT_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/json',
  'application/ld+json',
]);
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/**
 * Turns a fetched body into readable text. HTML is parsed (title, then the main article
 * when there is one, else the body without navigation chrome); plain text, Markdown, CSV and
 * JSON are read as they are. Anything else is UnreadablePageError.
 */
export function pageText(
  body: Buffer,
  contentType: string,
  charset: string | null,
  url: string,
): PageText {
  const type = contentType === '' ? sniffType(body) : contentType;
  if (HTML_TYPES.has(type)) {
    return htmlText(decode(body, charset ?? metaCharset(body)));
  }
  if (PLAIN_TEXT_TYPES.has(type) || type.startsWith('text/')) {
    return { title: fileName(url), text: tidy(decode(body, charset)) };
  }
  throw new UnreadablePageError(describeUnreadable(type));
}

function describeUnreadable(type: string): string {
  if (type === 'application/pdf')
    return 'PDF files cannot be read yet; paste the text you need instead';
  if (type.startsWith('image/')) return 'This link is an image, which cannot be read';
  if (type.startsWith('video/') || type.startsWith('audio/'))
    return 'This link is a video or audio file, which cannot be read';
  return `This link is a ${type || 'binary'} file, which cannot be read`;
}

/** Guesses HTML vs text for servers that send no Content-Type. */
function sniffType(body: Buffer): string {
  const head = body.subarray(0, 512).toString('latin1').trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('<body'))
    return 'text/html';
  if (head.startsWith('%pdf')) return 'application/pdf';
  return body.subarray(0, 512).includes(0) ? 'application/octet-stream' : 'text/plain';
}

/** `<meta charset>` or `<meta http-equiv="content-type" content="…charset=…">` near the top. */
function metaCharset(body: Buffer): string | null {
  const head = body.subarray(0, 4096).toString('latin1');
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/iu.exec(head)?.[1] ?? null;
}

function decode(body: Buffer, charset: string | null): string {
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    // An unknown label: UTF-8 is the web's default and decodes ASCII correctly.
    return new TextDecoder('utf-8').decode(body);
  }
}

function fileName(url: string): string {
  try {
    const path = new URL(url).pathname;
    return decodeURIComponent(path.split('/').filter(Boolean).at(-1) ?? '');
  } catch {
    return '';
  }
}

function htmlText(html: string): PageText {
  const document = parse(html);
  const root = child(document, 'html');
  const head = root ? child(root, 'head') : undefined;
  const body = root ? child(root, 'body') : undefined;

  const metaTitle = head ? metaContent(head, ['og:title', 'twitter:title']) : null;
  const titleElement = head ? child(head, 'title') : undefined;
  const h1 = body ? find(body, (e) => e.tagName === 'h1') : undefined;
  const title = tidyLine(
    (titleElement ? textOf(titleElement) : '') || metaTitle || (h1 ? textOf(h1) : ''),
  );

  if (!body) return { title, text: '' };
  const article =
    find(body, (e) => e.tagName === 'article') ??
    find(body, (e) => e.tagName === 'main') ??
    find(body, (e) => attr(e, 'role') === 'main');
  let text = article ? blockText(article, false) : '';
  if (text.length < MIN_ARTICLE_CHARS) text = blockText(body, true);
  const description = head ? metaContent(head, ['description', 'og:description']) : null;
  if (text.length < MIN_ARTICLE_CHARS && description && !text.includes(description)) {
    text = tidy(`${description}\n\n${text}`);
  }
  return { title, text };
}

function child(node: Node, tag: string): Element | undefined {
  if (!('childNodes' in node)) return undefined;
  return node.childNodes.find((c): c is Element => 'tagName' in c && c.tagName === tag);
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

function metaContent(head: Element, names: readonly string[]): string | null {
  for (const node of head.childNodes) {
    if (!('tagName' in node) || node.tagName !== 'meta') continue;
    const key = (attr(node, 'property') ?? attr(node, 'name') ?? '').toLowerCase();
    const content = attr(node, 'content')?.trim();
    if (names.includes(key) && content) return content;
  }
  return null;
}

/** Depth-first search for the first element matching `test` (skipped subtrees excluded). */
function find(node: Node, test: (e: Element) => boolean): Element | undefined {
  if (!('childNodes' in node)) return undefined;
  for (const c of node.childNodes) {
    if (!('tagName' in c) || SKIPPED.has(c.tagName) || isHidden(c)) continue;
    if (test(c)) return c;
    const hit = find(c, test);
    if (hit) return hit;
  }
  return undefined;
}

function isHidden(element: Element): boolean {
  return (
    attr(element, 'hidden') !== undefined ||
    attr(element, 'aria-hidden') === 'true' ||
    /display\s*:\s*none/iu.test(attr(element, 'style') ?? '')
  );
}

/** Inline text of an element, whitespace collapsed. */
function textOf(element: Element): string {
  return tidyLine(blockText(element, false));
}

/** Text of a subtree with a line break at every block boundary. */
function blockText(root: Element, skipChrome: boolean): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeName === '#text' && 'value' in node) {
      out.push(node.value.replace(/\s+/gu, ' '));
      return;
    }
    if (!('tagName' in node)) return;
    const tag = node.tagName;
    if (SKIPPED.has(tag) || isHidden(node)) return;
    if (skipChrome && BODY_CHROME.has(tag)) return;
    if (tag === 'pre') {
      out.push('\n', rawText(node), '\n');
      return;
    }
    const block = BLOCKS.has(tag);
    if (block) out.push('\n');
    if (tag === 'li') out.push('- ');
    if (/^h[1-6]$/u.test(tag)) out.push('\n');
    for (const c of node.childNodes) walk(c);
    if (tag === 'td' || tag === 'th') out.push(' | ');
    if (block) out.push('\n');
  };
  walk(root);
  // Table cells end in " | "; the last one on a row needs no separator.
  return tidy(out.join('').replace(/[ \t]*\|[ \t]*(?=\n|$)/gu, ''));
}

function rawText(node: Node): string {
  if (node.nodeName === '#text' && 'value' in node) return node.value;
  if (!('childNodes' in node)) return '';
  return node.childNodes.map(rawText).join('');
}

function tidyLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Trims every line, drops empty runs to one blank line. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/gu, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}
