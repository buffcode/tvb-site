import { describe, expect, it } from 'vitest';
import { BackendUnavailableError } from '../src/backend.ts';
import { GitHubClient, GitHubConflict, type FetchLike } from '../src/github/client.ts';

const TOKEN = 'ghs_secret-installation-token';
const OUTAGE = 'GitHub ist gerade nicht erreichbar. Bitte in einer Minute erneut versuchen.';

/** A client whose fetch answers with `respond` and records every request. */
function clientWith(respond: (request: Request) => Response | Promise<Response>) {
  const seen: Request[] = [];
  const fetch: FetchLike = async (request) => {
    seen.push(request);
    return respond(request);
  };
  const client = new GitHubClient({
    repo: { owner: 'tvb', repo: 'tvb-content' },
    token: async () => TOKEN,
    fetch,
  });
  return { client, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** The rejection of `promise`, failing the test when it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('GitHubClient', () => {
  it('sends the token, the API version and a neutral user agent to the repository path', async () => {
    const { client, seen } = clientWith(() => json(200, { sha: 'abc' }));
    const result = await client.request<{ sha: string }>('GET', '/git/ref/heads/main');
    expect(result).toEqual({ sha: 'abc' });
    const request = seen[0]!;
    expect(request.method).toBe('GET');
    expect(request.url).toBe('https://api.github.com/repos/tvb/tvb-content/git/ref/heads/main');
    expect(request.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(request.headers.get('accept')).toBe('application/vnd.github+json');
    expect(request.headers.get('x-github-api-version')).toBe('2022-11-28');
    expect(request.headers.get('user-agent')).toBe('tvb-mcp');
  });

  it('sends a body as JSON and counts the requests', async () => {
    const { client, seen } = clientWith(() => json(201, { sha: 'def' }));
    expect(client.requests).toBe(0);
    await client.request('POST', '/git/blobs', { content: 'x', encoding: 'utf-8' });
    await client.request('PATCH', '/git/refs/heads/main', { sha: 'def' });
    expect(client.requests).toBe(2);
    expect(seen[0]!.headers.get('content-type')).toBe('application/json');
    expect(await seen[0]!.json()).toEqual({ content: 'x', encoding: 'utf-8' });
    expect(seen[1]!.method).toBe('PATCH');
  });

  it('uses another base URL when given one', async () => {
    const seen: Request[] = [];
    const client = new GitHubClient({
      repo: { owner: 'o', repo: 'r' },
      token: async () => TOKEN,
      baseUrl: 'http://127.0.0.1:9999/',
      fetch: async (request) => {
        seen.push(request);
        return json(200, {});
      },
    });
    await client.request('GET', '/commits/abc');
    expect(seen[0]!.url).toBe('http://127.0.0.1:9999/repos/o/r/commits/abc');
  });

  it('answers undefined for an empty success', async () => {
    const { client } = clientWith(() => new Response(null, { status: 204 }));
    expect(await client.request('DELETE', '/git/refs/heads/draft/erika')).toBeUndefined();
  });

  it('answers undefined for 404', async () => {
    const { client } = clientWith(() => json(404, { message: 'Not Found' }));
    expect(await client.request('GET', '/git/ref/heads/nope')).toBeUndefined();
  });

  it('treats a 404 on a write as an outage, never as success', async () => {
    const { client } = clientWith(() => json(404, { message: 'Not Found' }));
    const error = await rejection(client.write('DELETE', '/git/refs/heads/draft/erika'));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as BackendUnavailableError).diagnostics).toEqual({
      reason: 'server',
      status: 404,
      endpoint: 'repo',
    });
    expect(String(error)).not.toContain('erika');
  });

  it('answers undefined for an empty success of a write', async () => {
    const { client } = clientWith(() => new Response(null, { status: 204 }));
    expect(await client.write('DELETE', '/git/refs/heads/draft/erika')).toBeUndefined();
  });

  it('sends a GraphQL request to /graphql and answers data and errors as sent', async () => {
    const { client, seen } = clientWith(() =>
      json(200, { data: { updateRefs: null }, errors: [{ message: 'stale' }] }),
    );
    const result = await client.graphql('mutation { x }', { input: { a: 1 } });
    expect(result).toEqual({ data: { updateRefs: null }, errors: [{ message: 'stale' }] });
    expect(seen[0]!.url).toBe('https://api.github.com/graphql');
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(await seen[0]!.json()).toEqual({
      query: 'mutation { x }',
      variables: { input: { a: 1 } },
    });
    expect(client.requests).toBe(1);
  });

  it('treats a GraphQL 404 or an empty answer as an outage', async () => {
    for (const response of [
      () => json(404, { message: 'Not Found' }),
      () => new Response(null, { status: 200 }),
    ]) {
      const { client } = clientWith(response);
      const error = await rejection(client.graphql('mutation { x }', {}));
      expect(error).toBeInstanceOf(BackendUnavailableError);
      expect((error as BackendUnavailableError).diagnostics?.reason).toBe('server');
    }
  });

  it.each([409, 422] as const)('throws GitHubConflict for %i', async (status) => {
    const { client } = clientWith(() => json(status, { message: 'Update is not a fast forward' }));
    const error = await rejection(client.request('PATCH', '/git/refs/heads/main', { sha: 'x' }));
    expect(error).toBeInstanceOf(GitHubConflict);
    expect((error as GitHubConflict).status).toBe(status);
    expect((error as GitHubConflict).message).toContain('Update is not a fast forward');
  });

  it.each([
    [500, 'server'],
    [502, 'server'],
    [503, 'server'],
    [401, 'auth'],
    [403, 'forbidden'],
  ] as const)('throws BackendUnavailableError for %i (reason %s)', async (status, reason) => {
    const { client } = clientWith(() => json(status, { message: `boom ${TOKEN}` }));
    const error = await rejection(client.request('GET', '/git/ref/heads/main'));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as Error).message).toBe(OUTAGE);
    expect((error as BackendUnavailableError).diagnostics).toEqual({
      reason,
      status,
      endpoint: 'repo',
    });
    expect(String(error)).not.toContain(TOKEN);
    expect(JSON.stringify(error)).not.toContain(TOKEN);
  });

  it('tells a missing permission apart from an outage', async () => {
    const { client } = clientWith(() =>
      json(403, { message: 'Resource not accessible by integration' }),
    );
    const error = await rejection(client.request('POST', '/git/blobs', { content: 'x' }));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as BackendUnavailableError).diagnostics?.reason).toBe('forbidden');
  });

  it('throws BackendUnavailableError for a network error, keeping only its name', async () => {
    const { client } = clientWith(() => {
      throw new TypeError(`fetch failed for Bearer ${TOKEN}`);
    });
    const error = await rejection(client.request('GET', '/git/ref/heads/main'));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as Error).message).toBe(OUTAGE);
    expect((error as BackendUnavailableError).diagnostics).toEqual({
      reason: 'network',
      endpoint: 'repo',
      errorName: 'TypeError',
    });
    expect(String(error)).not.toContain(TOKEN);
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String((error as Error).cause ?? '')).not.toContain(TOKEN);
  });

  it.each([
    [403, { 'x-ratelimit-remaining': '0' }],
    [403, { 'retry-after': '30' }],
    [429, { 'retry-after': '60' }],
    [429, {}],
  ])('throws BackendUnavailableError for a rate limit (%i %o)', async (status, headers) => {
    const { client } = clientWith(() => json(status, { message: 'rate limit' }, headers));
    const error = await rejection(client.request('GET', '/git/ref/heads/main'));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as Error).message).toContain('in einer Minute');
    expect((error as BackendUnavailableError).diagnostics).toEqual({
      reason: 'rate-limit',
      status,
      endpoint: 'repo',
    });
    expect(String(error)).not.toContain(TOKEN);
  });

  it('throws BackendUnavailableError for a malformed success body', async () => {
    const { client } = clientWith(
      () => new Response('{"sha": "abc', { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    const error = await rejection(client.request('GET', '/git/ref/heads/main'));
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as Error).message).toBe(OUTAGE);
    expect((error as BackendUnavailableError).diagnostics).toEqual({
      reason: 'server',
      status: 200,
      endpoint: 'repo',
    });
  });

  it('names only method and status for another failure, never the path or the token', async () => {
    const { client } = clientWith(() => json(400, { message: `bad ${TOKEN}` }));
    const error = await rejection(client.request('POST', '/git/refs/heads/draft/erika', {}));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BackendUnavailableError);
    expect(String(error)).toContain('400');
    expect(String(error)).toContain('POST');
    expect(String(error)).not.toContain('erika');
    expect(String(error)).not.toContain(TOKEN);
  });

  it('keeps a token from a conflict message', async () => {
    const { client } = clientWith(() => json(422, { message: `conflict ${TOKEN}` }));
    const error = await rejection(client.request('POST', '/git/refs', {}));
    expect(error).toBeInstanceOf(GitHubConflict);
    expect(String(error)).not.toContain(TOKEN);
  });
});
