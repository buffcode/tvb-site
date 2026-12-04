import {
  GITHUB_API,
  githubHeaders,
  networkOutage,
  outage,
  outageFor,
  runtimeFetch,
  trimBase,
  type FetchLike,
} from './client.ts';

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;
/** An installation token is renewed this long before GitHub lets it expire. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** `version 0` and the AlgorithmIdentifier `rsaEncryption, NULL` of a PKCS#8 RSA key. */
const PKCS8_RSA_PREFIX = [
  0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
];

class UnreadableKeyError extends Error {
  constructor() {
    super('The GitHub App private key is not a readable RSA key (PKCS#1 or PKCS#8 PEM).');
  }
}

const base64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const encodeJson = (value: unknown): string =>
  base64Url(new TextEncoder().encode(JSON.stringify(value)));

/** A DER length field. */
function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return [0x80 | bytes.length, ...bytes];
}

/** Offset of the first byte after the tag and length at `offset`. */
function contentStart(der: Uint8Array, offset: number): number {
  const first = der[offset + 1];
  if (first === undefined) throw new UnreadableKeyError();
  return first < 0x80 ? offset + 2 : offset + 2 + (first & 0x7f);
}

/** The DER of a PEM key as PKCS#8; a PKCS#1 key (GitHub's form) is wrapped into PKCS#8. */
function pkcs8Der(pem: string): Uint8Array<ArrayBuffer> {
  // A secret store may keep the line breaks as literal `\n` sequences.
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  } catch {
    throw new UnreadableKeyError();
  }
  // Both forms are SEQUENCE { INTEGER 0, … }; PKCS#8 continues with the AlgorithmIdentifier
  // SEQUENCE, PKCS#1 with the modulus INTEGER.
  if (der[0] !== 0x30) throw new UnreadableKeyError();
  const version = contentStart(der, 0);
  if (der[version] !== 0x02 || der[version + 1] !== 0x01 || der[version + 2] !== 0x00) {
    throw new UnreadableKeyError();
  }
  const next = der[version + 3];
  if (next === 0x30) return der;
  if (next !== 0x02) throw new UnreadableKeyError();
  const octets = [0x04, ...derLength(der.length)];
  const content = PKCS8_RSA_PREFIX.length + octets.length + der.length;
  const header = [0x30, ...derLength(content), ...PKCS8_RSA_PREFIX, ...octets];
  const wrapped = new Uint8Array(header.length + der.length);
  wrapped.set(header);
  wrapped.set(der, header.length);
  return wrapped;
}

async function importKey(pem: string): Promise<CryptoKey> {
  const der = pkcs8Der(pem);
  try {
    return await crypto.subtle.importKey('pkcs8', der, ALGORITHM, false, ['sign']);
  } catch {
    throw new UnreadableKeyError();
  }
}

/** An RS256 JWT for the GitHub App, valid from a minute ago for ten minutes. */
async function appJwt(key: CryptoKey, appId: string, nowMs: number): Promise<string> {
  const iat = Math.floor(nowMs / 1000) - 60;
  const unsigned = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({
    iss: appId,
    iat,
    exp: iat + 600,
  })}`;
  const signature = await crypto.subtle.sign(ALGORITHM, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

/** An installation token and when GitHub lets it expire (ms since the epoch). */
export interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

/** Where the token is kept; by default in the token function itself. */
export interface TokenCache {
  get(): TokenCacheEntry | undefined;
  set(value: TokenCacheEntry): void;
}

/** A cache in memory, private to one token function. */
function memoryCache(): TokenCache {
  let entry: TokenCacheEntry | undefined;
  return {
    get: () => entry,
    set: (value) => {
      entry = value;
    },
  };
}

/**
 * Installation tokens of a GitHub App, made with WebCrypto. A token is kept in `cache` (default:
 * in memory) until five minutes before it expires. With `dedupe` (default), callers asking at the
 * same time share one request; `dedupe: false` gives each its own, for runtimes that must not
 * share a promise between requests (Workers).
 */
export function githubAppAuth(options: {
  appId: string;
  privateKeyPem: string;
  installationId: string;
  fetch?: FetchLike;
  baseUrl?: string;
  now?: () => number;
  cache?: TokenCache;
  dedupe?: boolean;
}): () => Promise<string> {
  const fetchFn = options.fetch ?? runtimeFetch;
  const now = options.now ?? Date.now;
  const cache = options.cache ?? memoryCache();
  const dedupe = options.dedupe ?? true;
  const url = `${trimBase(options.baseUrl ?? GITHUB_API)}/app/installations/${options.installationId}/access_tokens`;
  let key: Promise<CryptoKey> | undefined;
  let pending: Promise<string> | undefined;

  async function fetchToken(): Promise<string> {
    key ??= importKey(options.privateKeyPem);
    const jwt = await appJwt(await key, options.appId, now());
    let response: Response;
    try {
      response = await fetchFn(new Request(url, { method: 'POST', headers: githubHeaders(jwt) }));
    } catch (error) {
      // The cause is dropped on purpose: a runtime may quote the request, JWT included.
      throw networkOutage(error, 'access_tokens');
    }
    const { status } = response;
    if (!response.ok) {
      // Another 4xx (404, 422): the App ID, key or installation ID do not fit together.
      throw (
        outageFor(response, 'access_tokens') ??
        outage({ reason: status < 500 ? 'auth' : 'server', status, endpoint: 'access_tokens' })
      );
    }
    const malformed = () => outage({ reason: 'server', status, endpoint: 'access_tokens' });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw malformed();
    }
    const { token, expires_at: expiresAt } = (body ?? {}) as Record<string, unknown>;
    const expires = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
    if (typeof token !== 'string' || !token || Number.isNaN(expires)) throw malformed();
    cache.set({ token, expiresAt: expires });
    return token;
  }

  return () => {
    const cached = cache.get();
    if (cached && now() < cached.expiresAt - REFRESH_MARGIN_MS) {
      return Promise.resolve(cached.token);
    }
    if (!dedupe) return fetchToken();
    pending ??= fetchToken().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
