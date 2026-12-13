import { MAX_SOURCE_TEXT } from '@aether/shared';
import { pageText, UnreadablePageError } from './page-text.js';
import { FetchError, safeFetch, type SafeFetchOptions } from './safe-fetch.js';

/** One link read for a session: its text, or why it could not be read. */
export type LinkReadResult =
  | { readonly status: 'read'; readonly title: string; readonly text: string }
  | { readonly status: 'failed'; readonly error: string };

/** Reads the pages behind the user's links. Never rejects except when `signal` aborts. */
export interface LinkReader {
  read(url: string, signal?: AbortSignal): Promise<LinkReadResult>;
}

const MAX_TITLE = 300;

export interface WebLinkReaderOptions extends Pick<
  SafeFetchOptions,
  'allowPrivate' | 'timeoutMs' | 'maxBytes' | 'resolve'
> {
  /** Test seam: replaces the network. */
  readonly fetch?: typeof safeFetch;
}

/** Reads links over the network with safeFetch and turns pages into text with pageText. */
export class WebLinkReader implements LinkReader {
  constructor(private readonly options: WebLinkReaderOptions = {}) {}

  async read(url: string, signal?: AbortSignal): Promise<LinkReadResult> {
    const { fetch = safeFetch, ...fetchOptions } = this.options;
    try {
      const page = await fetch(url, { ...fetchOptions, ...(signal ? { signal } : {}) });
      const { title, text } = pageText(page.body, page.contentType, page.charset, page.url);
      if (text.length === 0) {
        return {
          status: 'failed',
          error: 'The page has no readable text (it may need JavaScript or a sign-in)',
        };
      }
      return {
        status: 'read',
        title: clip(title, MAX_TITLE),
        text: clip(text, MAX_SOURCE_TEXT),
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof FetchError || error instanceof UnreadablePageError)
        return { status: 'failed', error: clip(error.message, 300) };
      return { status: 'failed', error: 'The page could not be read' };
    }
  }
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
