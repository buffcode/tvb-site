import { afterEach, describe, expect, it } from 'vitest';
import { BackendUnavailableError, StaleBranchError } from '../src/backend.ts';
import { GitHubClient, type FetchLike } from '../src/github/client.ts';
import { GitHubBackend } from '../src/github-backend.ts';
import { describeContentBackend } from './backend-contract.ts';
import { githubFake, type GitHubFake } from './github-fake.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

const fakes: GitHubFake[] = [];
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

/** A fake, a client on it and a backend on the client; `wrap` may intercept requests. */
async function setup(wrap: (fetch: FetchLike) => FetchLike = (fetch) => fetch) {
  const fake = await githubFake();
  fakes.push(fake);
  const seen: Request[] = [];
  const inner = wrap(fake.fetch);
  const client = new GitHubClient({
    repo: fake.repo,
    token: async () => 'test-token',
    fetch: async (request) => {
      seen.push(request.clone());
      return inner(request);
    },
  });
  return { fake, client, seen, backend: new GitHubBackend({ client }) };
}

describeContentBackend('GitHubBackend', async () => {
  const { fake, backend } = await setup();
  return { backend, addMergeCommitToMain: fake.addMergeCommitToMain };
});

/** `path` of a request below the repository, with its query. */
const repoPath = (request: Request) => {
  const url = new URL(request.url);
  return url.pathname.replace(/^\/repos\/tvb\/tvb-content/, '') + url.search;
};

const notFound = () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });

const serverError = () =>
  new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 });

describe('GitHubBackend', () => {
  it('saves one text file in at most 8 requests on a cached head and 10 on an uncached one', async () => {
    const { backend, client } = await setup();
    await backend.createBranch('draft/erika', 'main');

    // Uncached: a fresh backend on the same client knows no snapshot yet.
    const cold = new GitHubBackend({ client });
    const before = client.requests;
    const parent = (await cold.head('draft/erika'))!;
    const first = await cold.commit({
      branch: 'draft/erika',
      expectedParent: parent,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
      deletes: [],
    });
    const uncached = client.requests - before;
    expect(uncached).toBeLessThanOrEqual(10);

    // Cached: the snapshot of the head was read before the save.
    await backend.snapshot('draft/erika');
    const start = client.requests;
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: first,
      author: AUTHOR,
      message: 'b',
      writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }],
      deletes: [],
    });
    const cached = client.requests - start;
    expect(cached).toBeLessThanOrEqual(8);
    expect(cached).toBeLessThan(uncached);
  });

  it('sends the tree request of a commit once and each blob request once', async () => {
    const { backend, seen } = await setup();
    const main = (await backend.head('main'))!;
    const a = await backend.snapshotAt(main);
    const b = await backend.snapshotAt(main);
    const text = await a.readText('teams/kiga.yaml');
    expect(await b.readText('teams/kiga.yaml')).toBe(text);
    expect(await (await backend.snapshot('main'))!.readText('teams/kiga.yaml')).toBe(text);
    const paths = seen.map(repoPath);
    expect(paths.filter((p) => p.startsWith('/git/trees/'))).toHaveLength(1);
    expect(paths.filter((p) => p.startsWith('/git/blobs/'))).toHaveLength(1);
  });

  it('keeps only the last snapshots in its cache', async () => {
    const { backend, seen } = await setup();
    await backend.createBranch('draft/erika', 'main');
    const first = (await backend.head('draft/erika'))!;
    let head = first;
    await backend.snapshotAt(first);
    for (let i = 0; i < 9; i += 1) {
      head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: head,
        author: AUTHOR,
        message: `c${i}`,
        writes: [{ path: `teams/c${i}.yaml`, content: `name: C${i}\n` }],
        deletes: [],
      });
      await backend.snapshotAt(head);
    }
    const trees = () => seen.map(repoPath).filter((p) => p === `/git/commits/${first}`);
    expect(trees()).toHaveLength(1);
    await backend.snapshotAt(first);
    expect(trees()).toHaveLength(2);
  });

  it('refuses a truncated tree as an outage', async () => {
    const { backend } = await setup((fetch) => async (request) => {
      const response = await fetch(request);
      if (!new URL(request.url).pathname.includes('/git/trees/')) return response;
      const body = (await response.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, truncated: true }), { status: 200 });
    });
    await expect(backend.snapshot('main')).rejects.toBeInstanceOf(BackendUnavailableError);
  });

  it('decodes text as UTF-8 and keeps a byte order mark', async () => {
    const { backend } = await setup();
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    const text = '﻿name: Grüße ✓\n';
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: parent,
      author: AUTHOR,
      message: 'utf8',
      writes: [{ path: 'teams/u.yaml', content: text }],
      deletes: [],
    });
    const draft = (await backend.snapshot('draft/erika'))!;
    expect(await draft.readText('teams/u.yaml')).toBe(text);
    expect(await draft.size('teams/u.yaml')).toBe(new TextEncoder().encode(text).length);
  });

  it('refuses unknown branches and paths that leave the repository', async () => {
    const { backend } = await setup();
    await expect(backend.head('feature/x')).rejects.toThrow('Unbekannter Branch');
    await expect(backend.createBranch('main', 'main')).rejects.toThrow();
    await expect(backend.resetBranch('main', 'main')).rejects.toThrow();
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    for (const path of ['/etc/x', '../x', 'teams/../../x', '.git/config', 'a/.GIT/x', 'a//b', '']) {
      await expect(
        backend.commit({
          branch: 'draft/erika',
          expectedParent: parent,
          author: AUTHOR,
          message: 'x',
          writes: [{ path, content: 'x' }],
          deletes: [],
        }),
      ).rejects.toThrow('Ungültiger Pfad');
    }
    expect(await backend.head('draft/erika')).toBe(parent);
  });

  it('reports a ref that moved during the commit as a stale branch', async () => {
    let beforeCommit: (() => Promise<unknown>) | undefined;
    const { backend, client } = await setup((fetch) => async (request) => {
      const hook = beforeCommit;
      if (hook && request.method === 'POST' && new URL(request.url).pathname.endsWith('/commits')) {
        beforeCommit = undefined;
        await hook();
      }
      return fetch(request);
    });
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    const other = new GitHubBackend({ client });
    // Moves the branch between the head check and the ref update of `backend`.
    beforeCommit = () =>
      other.commit({
        branch: 'draft/erika',
        expectedParent: parent,
        author: AUTHOR,
        message: 'dazwischen',
        writes: [{ path: 'teams/z.yaml', content: 'name: Z\n' }],
        deletes: [],
      });
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: parent,
        author: AUTHOR,
        message: 'a',
        writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
        deletes: [],
      }),
    ).rejects.toBeInstanceOf(StaleBranchError);
  });

  it('retries a read once after a server error', async () => {
    let failNext = true;
    const { backend, client } = await setup((fetch) => async (request) => {
      if (failNext && request.method === 'GET') {
        failNext = false;
        return serverError();
      }
      return fetch(request);
    });
    expect(await backend.head('main')).toMatch(/^[0-9a-f]{40}$/);
    expect(client.requests).toBe(2);
  });

  it('gives up on a read that fails twice', async () => {
    const { backend, client } = await setup(() => async () => serverError());
    await expect(backend.head('main')).rejects.toBeInstanceOf(BackendUnavailableError);
    expect(client.requests).toBe(2);
  });

  it('does not retry a write after a server error', async () => {
    let posts = 0;
    const { backend } = await setup((fetch) => async (request) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/git/trees')) {
        posts += 1;
        return serverError();
      }
      return fetch(request);
    });
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: parent,
        author: AUTHOR,
        message: 'a',
        writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
        deletes: [],
      }),
    ).rejects.toBeInstanceOf(BackendUnavailableError);
    expect(posts).toBe(1);
    expect(await backend.head('draft/erika')).toBe(parent);
  });

  it('treats a 404 on a ref update as an error, never as success', async () => {
    const { backend } = await setup(
      (fetch) => async (request) =>
        request.method === 'PATCH' || request.method === 'DELETE' ? notFound() : fetch(request),
    );
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: parent,
        author: AUTHOR,
        message: 'a',
        writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
        deletes: [],
      }),
    ).rejects.toBeInstanceOf(BackendUnavailableError);
    await expect(backend.merge('draft/erika', parent, 'main')).rejects.toBeInstanceOf(
      BackendUnavailableError,
    );
    await expect(backend.deleteBranch('draft/erika')).rejects.toBeInstanceOf(
      BackendUnavailableError,
    );
    await expect(backend.resetBranch('draft/erika', 'main')).rejects.toBeInstanceOf(
      BackendUnavailableError,
    );
  });

  it('keeps branch names, paths and GitHub messages out of its errors', async () => {
    const { backend } = await setup(
      (fetch) => async (request) =>
        request.method === 'POST' && new URL(request.url).pathname.endsWith('/git/trees')
          ? new Response(
              JSON.stringify({ message: 'tree.path teams/geheim.yaml in draft/erika' }),
              {
                status: 422,
              },
            )
          : fetch(request),
    );
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;
    const error = await backend
      .commit({
        branch: 'draft/erika',
        expectedParent: parent,
        author: AUTHOR,
        message: 'a',
        writes: [{ path: 'teams/geheim.yaml', content: 'name: A\n' }],
        deletes: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(StaleBranchError);
    expect(String(error)).not.toMatch(/geheim|erika|test-token/);
  });

  describe('buildState', () => {
    it.each([
      ['no check run', undefined, { state: 'pending' }],
      ['a queued run', { status: 'queued' }, { state: 'pending' }],
      ['a running run', { status: 'in_progress' }, { state: 'pending' }],
      ['a successful run', { status: 'completed', conclusion: 'success' }, { state: 'ok' }],
      [
        'a failed run',
        {
          status: 'completed',
          conclusion: 'failure',
          output: { summary: 'Build kaputt', text: 'Zeile 3' },
        },
        { state: 'failed', log: 'Build kaputt\nZeile 3' },
      ],
      [
        'a failed run without output',
        { status: 'completed', conclusion: 'failure' },
        { state: 'failed', log: '' },
      ],
    ] as const)('maps %s', async (_label, run, expected) => {
      const { backend, fake } = await setup();
      const main = (await backend.head('main'))!;
      if (run) fake.setCheckRun(main, { ...run });
      expect(await backend.buildState('main', main)).toEqual(expected);
    });

    it('reads only the run of its check name', async () => {
      const { fake, client } = await setup();
      const backend = new GitHubBackend({ client, checkName: 'deploy' });
      const main = (await backend.head('main'))!;
      fake.setCheckRun(main, { status: 'completed', conclusion: 'failure' });
      expect(await backend.buildState('main', main)).toEqual({ state: 'pending' });
      fake.setCheckRun(main, { status: 'completed', conclusion: 'success', name: 'deploy' });
      expect(await backend.buildState('main', main)).toEqual({ state: 'ok' });
    });
  });

  it('never reports a sync error', async () => {
    const { backend } = await setup();
    expect(backend.syncError).toBeUndefined();
  });
});
