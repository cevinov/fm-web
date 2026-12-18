import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';

export const DEFAULT_MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const DEFAULT_MAX_REDIRECTS = 5;

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export class RemoteFetchError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'RemoteFetchError';
    this.statusCode = statusCode;
  }
}

function isBlockedIpv4(ip: string): boolean {
  const octets = ip.split('.').map((n) => Number(n));
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function parseIpv6Hextets(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return null;

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        // Dotted-decimal IPv4 tail must appear only as the final token
        if (i !== tokens.length - 1) return null;
        const octets = tok.split('.').map((n) => Number(n));
        if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
          return null;
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0]);
  const right = parseSegment(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(rawIp: string): boolean {
  const g = parseIpv6Hextets(rawIp);
  if (!g) return true; // Fail closed on unparseable IPv6

  const allZeroFirst6 =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
  // Unspecified (::) and loopback (::1)
  if (allZeroFirst6 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;

  // ULA fc00::/7, Link-local fe80::/10, Site-local (deprecated) fec0::/10, Multicast ff00::/8
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  if ((g[0] & 0xffc0) === 0xfec0) return true;
  if ((g[0] & 0xff00) === 0xff00) return true;

  // Embedded IPv4 prefixes:
  // - IPv4-mapped (::ffff:0:0/96)
  // - IPv4-translated (::ffff:0:0:0/96)
  // - Deprecated IPv4-compatible (::/96)
  // - NAT64 well-known prefix (64:ff9b::/96)
  const isIpv4Mapped =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff;
  const isIpv4Translated =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0;
  const isIpv4Compat = allZeroFirst6;
  const isNat64 =
    g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;

  if (isIpv4Mapped || isIpv4Translated || isIpv4Compat || isNat64) {
    const embeddedIpv4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isBlockedIpv4(embeddedIpv4);
  }

  return false;
}

export function isBlockedIpAddress(address: string): boolean {
  const stripped = address.replace(/^\[|\]$/g, '');
  const version = net.isIP(stripped);
  if (version === 4) return isBlockedIpv4(stripped);
  if (version === 6) return isBlockedIpv6(stripped);
  return true;
}

const defaultLookup: DnsLookupFn = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Validates that a remote URL uses HTTPS and resolves exclusively to public IPs
 * (blocking localhost, loopback, RFC1918 private, CGNAT/Tailscale, and link-local ranges).
 */
export async function assertSafeRemoteUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultLookup,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RemoteFetchError('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new RemoteFetchError('Only HTTPS URLs are allowed for remote pack imports.');
  }
  if (parsed.username || parsed.password) {
    throw new RemoteFetchError('Embedded credentials in URLs are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new RemoteFetchError(`Blocked local or private host: "${parsed.hostname}".`);
  }

  const strippedHost = host.replace(/^\[|\]$/g, '');
  if (net.isIP(strippedHost) !== 0) {
    if (isBlockedIpAddress(strippedHost)) {
      throw new RemoteFetchError(`Blocked private or loopback IP address: "${strippedHost}".`);
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookupFn(host);
  } catch {
    throw new RemoteFetchError(`Failed to resolve host "${parsed.hostname}".`, 502);
  }
  if (!resolved || resolved.length === 0) {
    throw new RemoteFetchError(`No DNS records found for "${parsed.hostname}".`, 502);
  }
  for (const rec of resolved) {
    if (isBlockedIpAddress(rec.address)) {
      throw new RemoteFetchError(
        `Blocked host "${parsed.hostname}" resolving to private or loopback address.`,
      );
    }
  }

  return parsed;
}

export interface FetchSafeRemoteOptions {
  headers?: Record<string, string>;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  lookupFn?: DnsLookupFn;
}

export interface FetchSafeRemoteResult {
  buffer: Buffer;
  contentType: string;
  finalUrl: string;
}

/**
 * Downloads a remote HTTPS resource safely, validating initial & redirected hosts against SSRF,
 * stripping `Authorization` across origin changes (e.g. Kaggle -> GCS), and capping response size.
 */
export async function fetchSafeRemoteBuffer(
  rawUrl: string,
  options: FetchSafeRemoteOptions = {},
): Promise<FetchSafeRemoteResult> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const fetchImpl = options.fetchFn ?? fetch;
  const lookupFn = options.lookupFn ?? defaultLookup;

  let currentUrl = await assertSafeRemoteUrl(rawUrl, lookupFn);
  let currentHeaders: Record<string, string> = { ...(options.headers ?? {}) };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let response: Response;
    try {
      response = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        headers: currentHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new RemoteFetchError(
        `Network request failed: ${err instanceof Error ? err.message : String(err)}`,
        502,
      );
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get('location');
      if (!location) {
        throw new RemoteFetchError(`Upstream redirect (${response.status}) missing Location header.`, 502);
      }
      if (hop === maxRedirects) {
        throw new RemoteFetchError('Too many redirects while downloading remote pack.', 502);
      }
      let resolvedLocation: string;
      try {
        resolvedLocation = new URL(location, currentUrl).toString();
      } catch {
        throw new RemoteFetchError('Upstream redirect returned an invalid Location header.', 502);
      }
      const nextUrl = await assertSafeRemoteUrl(resolvedLocation, lookupFn);
      if (nextUrl.origin !== currentUrl.origin) {
        const nextHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(currentHeaders)) {
          const lower = k.toLowerCase();
          if (lower !== 'authorization' && lower !== 'cookie') {
            nextHeaders[k] = v;
          }
        }
        currentHeaders = nextHeaders;
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const upstreamStatus = response.status;
      if (upstreamStatus === 401 || upstreamStatus === 403) {
        throw new RemoteFetchError(
          `Remote server denied access (HTTP ${upstreamStatus}).`,
          401,
        );
      }
      if (upstreamStatus === 404) {
        throw new RemoteFetchError('Remote dataset or file not found (404).', 404);
      }
      throw new RemoteFetchError(`Remote download failed with HTTP ${upstreamStatus}.`, 502);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredLen = Number(contentLengthHeader);
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw new RemoteFetchError(`Remote file exceeds maximum download size limit (${maxBytes} bytes).`, 413);
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
              await reader.cancel().catch(() => {});
              throw new RemoteFetchError(
                `Remote file exceeds maximum download size limit (${maxBytes} bytes).`,
                413,
              );
            }
            chunks.push(Buffer.from(value));
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const arr = Buffer.from(await response.arrayBuffer());
      if (arr.length > maxBytes) {
        throw new RemoteFetchError(`Remote file exceeds maximum download size limit (${maxBytes} bytes).`, 413);
      }
      chunks.push(arr);
    }

    return {
      buffer: Buffer.concat(chunks),
      contentType: response.headers.get('content-type') ?? '',
      finalUrl: currentUrl.toString(),
    };
  }

  throw new RemoteFetchError('Exceeded redirect limit while downloading remote pack.', 502);
}
