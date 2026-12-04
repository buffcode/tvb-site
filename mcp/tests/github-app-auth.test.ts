import { createPrivateKey } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { BackendUnavailableError } from '../src/backend.ts';
import { githubAppAuth, type TokenCacheEntry } from '../src/github/app-auth.ts';
import type { FetchLike } from '../src/github/client.ts';

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const NOW_S = NOW / 1000;

/** PEM text of the test key, as PKCS#8 and as PKCS#1 (the form GitHub hands out). */
const pem: { pkcs8: string; pkcs1: string } = { pkcs8: '', pkcs1: '' };
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { ...ALGORITHM, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify'],
  );
  publicKey = pair.publicKey;
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  for (const type of ['pkcs8', 'pkcs1'] as const) {
    pem[type] = key.export({ type, format: 'pem' }).toString();
  }
});

const fromBase64Url = (text: string) => Buffer.from(text, 'base64url');

/** A fetch that hands out installation tokens `tok-1`, `tok-2`, … expiring after `lifetime` ms. */
function tokenServer(clock: { now: number }, lifetime = 60 * 60 * 1000) {
  const seen: Request[] = [];
  const fetch: FetchLike = async (request) => {
    seen.push(request);
    return new Response(
      JSON.stringify({
        token: `tok-${seen.length}`,
        expires_at: new Date(clock.now + lifetime).toISOString().replace(/\.\d+Z$/, 'Z'),
      }),
      { status: 201, headers: { 'content-type': 'application/json' } },
    );
  };
  return { fetch, seen };
}

describe('githubAppAuth', () => {
  it.each(['pkcs8', 'pkcs1', 'pkcs1-escaped'] as const)(
    'asks for an installation token with an RS256 JWT (%s key)',
    async (form) => {
      const clock = { now: NOW };
      const { fetch, seen } = tokenServer(clock);
      const token = githubAppAuth({
        appId: '123456',
        // A secret store may keep the line breaks as literal `\\n` sequences.
        privateKeyPem:
          form === 'pkcs1-escaped' ? pem.pkcs1.trim().replace(/\n/g, '\\n') : pem[form],
        installationId: '987',
        fetch,
        now: () => clock.now,
      });
      expect(await token()).toBe('tok-1');

      const request = seen[0]!;
      expect(request.method).toBe('POST');
      expect(request.url).toBe('https://api.github.com/app/installations/987/access_tokens');
      expect(request.headers.get('accept')).toBe('application/vnd.github+json');
      expect(request.headers.get('x-github-api-version')).toBe('2022-11-28');
      expect(request.headers.get('user-agent')).toBe('tvb-mcp');
      const jwt = request.headers.get('authorization')!.replace(/^Bearer /, '');
      const [header, payload, signature] = jwt.split('.');
      expect(jwt).not.toContain('=');
      expect(JSON.parse(fromBase64Url(header!).toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
      expect(JSON.parse(fromBase64Url(payload!).toString())).toEqual({
        iss: '123456',
        iat: NOW_S - 60,
        exp: NOW_S + 540,
      });
      const valid = await crypto.subtle.verify(
        ALGORITHM,
        publicKey,
        fromBase64Url(signature!),
        new TextEncoder().encode(`${header}.${payload}`),
      );
      expect(valid).toBe(true);
    },
  );

  it('keeps the token until five minutes before it expires, then fetches a new one', async () => {
    const clock = { now: NOW };
    const { fetch, seen } = tokenServer(clock);
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch,
      now: () => clock.now,
    });
    expect(await token()).toBe('tok-1');
    clock.now = NOW + 54 * 60 * 1000 + 59 * 1000;
    expect(await token()).toBe('tok-1');
    expect(seen).toHaveLength(1);
    clock.now = NOW + 55 * 60 * 1000;
    expect(await token()).toBe('tok-2');
    expect(seen).toHaveLength(2);
  });

  it('asks only once when several callers want a token at the same time', async () => {
    const clock = { now: NOW };
    const { fetch, seen } = tokenServer(clock);
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch,
      now: () => clock.now,
    });
    expect(await Promise.all([token(), token(), token()])).toEqual(['tok-1', 'tok-1', 'tok-1']);
    expect(seen).toHaveLength(1);
  });

  it('asks once per caller without dedupe', async () => {
    const clock = { now: NOW };
    const { fetch, seen } = tokenServer(clock);
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch,
      now: () => clock.now,
      dedupe: false,
    });
    const tokens = await Promise.all([token(), token(), token()]);
    expect(tokens.toSorted()).toEqual(['tok-1', 'tok-2', 'tok-3']);
    expect(seen).toHaveLength(3);
  });

  it('keeps the token in an injected cache, shared by every token function on it', async () => {
    const clock = { now: NOW };
    const { fetch, seen } = tokenServer(clock);
    let stored: TokenCacheEntry | undefined;
    const cache = { get: () => stored, set: (value: TokenCacheEntry) => (stored = value) };
    const auth = () =>
      githubAppAuth({
        appId: '1',
        privateKeyPem: pem.pkcs8,
        installationId: '2',
        fetch,
        now: () => clock.now,
        cache,
      });
    expect(await auth()()).toBe('tok-1');
    expect(stored).toEqual({ token: 'tok-1', expiresAt: NOW + 60 * 60 * 1000 });
    // Another isolate (a new token function) finds it in the cache.
    expect(await auth()()).toBe('tok-1');
    expect(seen).toHaveLength(1);
    // Five minutes before it expires, the cached token is renewed and the cache updated.
    clock.now = NOW + 55 * 60 * 1000;
    expect(await auth()()).toBe('tok-2');
    expect(stored?.token).toBe('tok-2');
    expect(seen).toHaveLength(2);
  });

  it('uses a token already in the injected cache without asking GitHub', async () => {
    const { fetch, seen } = tokenServer({ now: NOW });
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch,
      now: () => NOW,
      cache: { get: () => ({ token: 'from-cache', expiresAt: NOW + 30 * 60 * 1000 }), set() {} },
    });
    expect(await token()).toBe('from-cache');
    expect(seen).toHaveLength(0);
  });

  it('uses another base URL when given one', async () => {
    const clock = { now: NOW };
    const { fetch, seen } = tokenServer(clock);
    await githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch,
      baseUrl: 'http://127.0.0.1:9999/',
      now: () => clock.now,
    })();
    expect(seen[0]!.url).toBe('http://127.0.0.1:9999/app/installations/2/access_tokens');
  });

  it.each([
    [
      'a server error',
      () => new Response('{}', { status: 500 }),
      { reason: 'server', status: 500 },
    ],
    ['a refused key', () => new Response('{}', { status: 401 }), { reason: 'auth', status: 401 }],
    [
      'a missing installation',
      () => new Response('{}', { status: 404 }),
      { reason: 'auth', status: 404 },
    ],
    [
      'an answer without a token',
      () => new Response('{}', { status: 201 }),
      { reason: 'server', status: 201 },
    ],
    [
      'a malformed answer',
      () => new Response('{"token', { status: 201 }),
      { reason: 'server', status: 201 },
    ],
    [
      'a rate limit',
      () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
      { reason: 'rate-limit', status: 403 },
    ],
    ['a 429', () => new Response('{}', { status: 429 }), { reason: 'rate-limit', status: 429 }],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed');
      },
      { reason: 'network', errorName: 'TypeError' },
    ],
  ] as const)(
    'throws BackendUnavailableError without secrets for %s, then tries again',
    async (_, fail, diagnostics) => {
      const clock = { now: NOW };
      const server = tokenServer(clock);
      let jwt = '';
      let calls = 0;
      const token = githubAppAuth({
        appId: '1',
        privateKeyPem: pem.pkcs8,
        installationId: '2',
        fetch: async (request) => {
          calls += 1;
          jwt = request.headers.get('authorization')!.replace(/^Bearer /, '');
          return calls === 1 ? fail() : server.fetch(request);
        },
        now: () => clock.now,
      });
      const error = await token().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendUnavailableError);
      expect((error as Error).message).toContain('in einer Minute');
      expect((error as BackendUnavailableError).diagnostics).toEqual({
        ...diagnostics,
        endpoint: 'access_tokens',
      });
      const body = pem.pkcs8.split('\n')[1]!;
      for (const text of [String(error), JSON.stringify(error)]) {
        expect(text).not.toContain(jwt);
        expect(text).not.toContain(jwt.split('.')[2]!);
        expect(text).not.toContain(body);
      }
      expect(await token()).toMatch(/^tok-/);
    },
  );

  it('gives callers asking at the same time one shared rejection', async () => {
    let calls = 0;
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: pem.pkcs8,
      installationId: '2',
      fetch: async () => {
        calls += 1;
        return new Response('{}', { status: 503 });
      },
      now: () => NOW,
    });
    const results = await Promise.allSettled([token(), token(), token()]);
    expect(calls).toBe(1);
    const reasons = results.map((r) => (r.status === 'rejected' ? r.reason : undefined));
    expect(reasons[0]).toBeInstanceOf(BackendUnavailableError);
    expect(reasons[1]).toBe(reasons[0]);
    expect(reasons[2]).toBe(reasons[0]);
  });

  it('rejects an unreadable key without echoing it', async () => {
    const token = githubAppAuth({
      appId: '1',
      privateKeyPem: 'not a key at all',
      installationId: '2',
      fetch: tokenServer({ now: NOW }).fetch,
      now: () => NOW,
    });
    const error = await token().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('not a key at all');
  });
});
