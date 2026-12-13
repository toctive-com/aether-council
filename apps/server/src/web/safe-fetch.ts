import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

/**
 * Fetches pages for the user's links without turning the server into a proxy into its own
 * network (SSRF). Every host is resolved once, every address checked, and the connection
 * pinned to the checked address, so DNS rebinding between check and connect is impossible.
 * Redirects are followed by hand and each hop is checked again.
 */

export interface SafeFetchOptions {
  /** Allow loopback and private addresses (local development and tests only). */
  readonly allowPrivate?: boolean;
  readonly timeoutMs?: number;
  /** Cap on the (decompressed) body; longer bodies are cut off, not rejected. */
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
  readonly signal?: AbortSignal;
  /** Test seam: replaces DNS resolution. */
  readonly resolve?: (hostname: string) => Promise<readonly LookupAddress[]>;
}

export interface FetchedPage {
  /** Where the content came from, after redirects. */
  readonly url: string;
  readonly status: number;
  /** Media type, lower-cased, without parameters (`text/html`). */
  readonly contentType: string;
  /** The `charset` parameter of Content-Type, when given. */
  readonly charset: string | null;
  readonly body: Buffer;
  /** True when the body was cut off at `maxBytes`. */
  readonly truncated: boolean;
}

/** Why a fetch failed, phrased for the user (it ends up on the source). */
export class FetchError extends Error {
  override readonly name = 'FetchError';
  constructor(
    readonly code:
      | 'INVALID_URL'
      | 'BLOCKED_ADDRESS'
      | 'DNS_FAILED'
      | 'TIMEOUT'
      | 'TOO_MANY_REDIRECTS'
      | 'HTTP_STATUS'
      | 'NETWORK',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export const SAFE_FETCH_DEFAULTS = {
  timeoutMs: 10_000,
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 5,
} as const;

const USER_AGENT = 'Mozilla/5.0 (compatible; AetherCouncil link reader)';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Addresses that are not on the public internet (IANA special-purpose registries). */
const BLOCKED = (() => {
  const list = new BlockList();
  const v4: [string, number][] = [
    ['0.0.0.0', 8], // "this" network
    ['10.0.0.0', 8], // private
    ['100.64.0.0', 10], // carrier-grade NAT
    ['127.0.0.0', 8], // loopback
    ['169.254.0.0', 16], // link-local, incl. cloud metadata (169.254.169.254)
    ['172.16.0.0', 12], // private
    ['192.0.0.0', 24], // IETF protocol assignments
    ['192.0.2.0', 24], // documentation
    ['192.88.99.0', 24], // 6to4 relay anycast
    ['192.168.0.0', 16], // private
    ['198.18.0.0', 15], // benchmarking
    ['198.51.100.0', 24], // documentation
    ['203.0.113.0', 24], // documentation
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4], // reserved, incl. broadcast
  ];
  for (const [net, prefix] of v4) list.addSubnet(net, prefix, 'ipv4');
  const v6: [string, number][] = [
    ['::', 128], // unspecified
    ['::1', 128], // loopback
    ['64:ff9b::', 96], // NAT64 (embeds IPv4)
    ['64:ff9b:1::', 48], // local NAT64
    ['100::', 64], // discard
    ['2001::', 23], // IETF protocol assignments, incl. Teredo
    ['2001:db8::', 32], // documentation
    ['2002::', 16], // 6to4 (embeds IPv4)
    ['fc00::', 7], // unique local
    ['fe80::', 10], // link-local
    ['ff00::', 8], // multicast
  ];
  for (const [net, prefix] of v6) list.addSubnet(net, prefix, 'ipv6');
  return list;
})();

/** Whether an IP address is on the public internet. IPv4-mapped IPv6 is judged as IPv4. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !BLOCKED.check(address, 'ipv4');
  if (family !== 6) return false;
  const mapped = mappedIpv4(address);
  if (mapped !== null) return isPublicAddress(mapped);
  return !BLOCKED.check(address, 'ipv6');
}

/** `::ffff:1.2.3.4` (in any spelling) → `1.2.3.4`; null when not IPv4-mapped. */
function mappedIpv4(address: string): string | null {
  let canonical: string;
  try {
    // The URL parser serialises IPv6 canonically: an IPv4-mapped address becomes ::ffff:a:b.
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(canonical);
  if (!hex) return null;
  const hi = Number.parseInt(hex[1]!, 16);
  const lo = Number.parseInt(hex[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

const systemResolve = (hostname: string): Promise<readonly LookupAddress[]> =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    );
  });

/** Resolves a host and refuses it when any address is not public (unless allowed). */
async function checkedAddresses(
  hostname: string,
  options: SafeFetchOptions,
): Promise<LookupAddress[]> {
  const literal = hostname.replace(/^\[|\]$/gu, '');
  let addresses: LookupAddress[];
  if (isIP(literal) !== 0) {
    addresses = [{ address: literal, family: isIP(literal) }];
  } else {
    try {
      addresses = [...(await (options.resolve ?? systemResolve)(hostname))];
    } catch (error) {
      throw new FetchError('DNS_FAILED', `The site "${hostname}" could not be found`, {
        cause: error,
      });
    }
    if (addresses.length === 0)
      throw new FetchError('DNS_FAILED', `The site "${hostname}" could not be found`);
  }
  if (!options.allowPrivate && !addresses.every((a) => isPublicAddress(a.address))) {
    throw new FetchError(
      'BLOCKED_ADDRESS',
      'This link points to a private or local network address, which the server does not open',
    );
  }
  return addresses;
}

function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchError('INVALID_URL', 'This is not a valid web address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new FetchError('INVALID_URL', 'Only http and https links can be read');
  if (url.username !== '' || url.password !== '')
    throw new FetchError('INVALID_URL', 'Links with a user name or password are not opened');
  return url;
}

/**
 * GETs `rawUrl`, following up to `maxRedirects` redirects. Resolves with the final page
 * (any 2xx); rejects with a FetchError otherwise.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<FetchedPage> {
  const timeoutMs = options.timeoutMs ?? SAFE_FETCH_DEFAULTS.timeoutMs;
  const maxRedirects = options.maxRedirects ?? SAFE_FETCH_DEFAULTS.maxRedirects;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;

  let url = parseUrl(rawUrl);
  for (let hop = 0; ; hop += 1) {
    const addresses = await checkedAddresses(url.hostname, options);
    const response = await get(url, addresses, signal, timeoutMs);
    const status = response.statusCode ?? 0;
    if (REDIRECTS.has(status)) {
      response.resume();
      const location = response.headers.location;
      if (!location)
        throw new FetchError('HTTP_STATUS', `The site answered ${status} without a target`);
      if (hop >= maxRedirects)
        throw new FetchError('TOO_MANY_REDIRECTS', 'The link redirects too many times');
      url = parseUrl(new URL(location, url).toString());
      continue;
    }
    if (status < 200 || status >= 300) {
      response.resume();
      throw new FetchError('HTTP_STATUS', describeStatus(status));
    }
    const [mediaType = '', ...params] = (response.headers['content-type'] ?? '')
      .split(';')
      .map((p) => p.trim());
    const charset =
      params
        .map((p) => /^charset\s*=\s*"?([^";]+)"?$/iu.exec(p)?.[1])
        .find((c) => c !== undefined) ?? null;
    const { body, truncated } = await readBody(
      response,
      options.maxBytes ?? SAFE_FETCH_DEFAULTS.maxBytes,
      signal,
      timeoutMs,
    );
    url.hash = '';
    return {
      url: url.toString(),
      status,
      contentType: mediaType.toLowerCase(),
      charset,
      body,
      truncated,
    };
  }
}

function describeStatus(status: number): string {
  if (status === 401 || status === 403)
    return `The site refused access (${status}); it may need a sign-in`;
  if (status === 404 || status === 410) return `The page was not found (${status})`;
  if (status === 429) return 'The site is limiting requests (429); try again later';
  if (status >= 500) return `The site had an error (${status})`;
  return `The site answered ${status}`;
}

function get(
  url: URL,
  addresses: readonly LookupAddress[],
  signal: AbortSignal,
  timeoutMs: number,
): Promise<IncomingMessage> {
  // Connect only to the addresses that were checked; the hostname still drives TLS and Host.
  const lookup: LookupFunction = (_hostname, lookupOptions, callback) => {
    if (lookupOptions.all) callback(null, [...addresses]);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError(signal, timeoutMs));
      return;
    }
    const req = request(
      url,
      {
        method: 'GET',
        lookup,
        signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'en;q=0.9, *;q=0.5',
        },
      },
      resolve,
    );
    req.on('error', (error) =>
      reject(
        signal.aborted
          ? abortError(signal, timeoutMs)
          : new FetchError('NETWORK', `The site could not be reached (${networkReason(error)})`, {
              cause: error,
            }),
      ),
    );
    req.end();
  });
}

function networkReason(error: Error): string {
  const code = (error as NodeJS.ErrnoException).code;
  switch (code) {
    case 'ECONNREFUSED':
      return 'connection refused';
    case 'ECONNRESET':
      return 'connection reset';
    case 'ETIMEDOUT':
      return 'timed out';
    case 'CERT_HAS_EXPIRED':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'its security certificate is not valid';
    default:
      return code ?? error.message;
  }
}

function abortError(signal: AbortSignal, timeoutMs: number): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof DOMException && reason.name === 'TimeoutError') {
    return new FetchError(
      'TIMEOUT',
      `The site did not answer within ${Math.round(timeoutMs / 1000)} seconds`,
    );
  }
  return reason instanceof Error ? reason : new Error('Cancelled');
}

/** Reads (and decompresses) the body up to `maxBytes`. */
async function readBody(
  response: IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ body: Buffer; truncated: boolean }> {
  const encoding = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
  let stream: Readable = response;
  if (encoding === 'gzip' || encoding === 'x-gzip') stream = response.pipe(createGunzip());
  else if (encoding === 'deflate') stream = response.pipe(createInflate());
  else if (encoding === 'br') stream = response.pipe(createBrotliDecompress());

  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of stream) {
      if (signal.aborted) throw abortError(signal, timeoutMs);
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      if (size + buffer.length > maxBytes) {
        chunks.push(buffer.subarray(0, maxBytes - size));
        size = maxBytes;
        truncated = true;
        break;
      }
      chunks.push(buffer);
      size += buffer.length;
    }
  } catch (error) {
    if (signal.aborted) throw abortError(signal, timeoutMs);
    if (error instanceof FetchError) throw error;
    throw new FetchError('NETWORK', 'The page could not be downloaded completely', {
      cause: error,
    });
  } finally {
    response.destroy();
    if (stream !== response) stream.destroy();
  }
  return { body: Buffer.concat(chunks, size), truncated };
}
