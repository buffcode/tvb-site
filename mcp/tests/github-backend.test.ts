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

/** `count` added files, more than GitHub lists. */
const manyFiles = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ filename: `teams/t${i}.yaml`, status: 'added' }));

const notFound = () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });

const serverError = () =>
  new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 });

describe('GitHubBackend', () => {
  it('saves one text file in 4 requests on a cached head and 7 on an uncached one', async () => {
    const { backend, client, seen } = await setup();
    await backend.createBranch('draft/erika', 'main');
    const parent = (await backend.head('draft/erika'))!;

    // Uncached: a fresh backend on the same client knows no snapshot and no repository id yet.
    const cold = new GitHubBackend({ client });
    const before = seen.length;
    const first = await cold.commit({
      branch: 'draft/erika',
      expectedParent: parent,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
      deletes: [],
    });
    expect(
      seen.slice(before).map((r) => `${r.method} ${repoPath(r).replace(/[0-9a-f]{40}/g, '<sha>')}`),
    ).toEqual([
      'GET /git/ref/heads/draft/erika',
      'GET /git/commits/<sha>',
      'GET /git/trees/<sha>?recursive=1',
      'POST /git/trees',
      'POST /git/commits',
      'GET ',
      'POST /graphql',
    ]);

    // Cached: the same backend saves again on the commit it just made.
    const start = client.requests;
    const second = await cold.commit({
      branch: 'draft/erika',
      expectedParent: first,
      author: AUTHOR,
      message: 'b',
      writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }],
      deletes: [],
    });
    expect(client.requests - start).toBe(4);

    // Reading the saved state back costs nothing in a scoped view: head, tree and blob are known.
    const view = cold.scoped();
    expect(await view.head('draft/erika')).toBe(second);
    const afterHead = client.requests;
    await view.commit({
      branch: 'draft/erika',
      expectedParent: second,
      author: AUTHOR,
      message: 'c',
      writes: [{ path: 'teams/c.yaml', content: 'name: C\n' }],
      deletes: [],
    });
    const draft = (await view.snapshot('draft/erika'))!;
    expect(await draft.readText('teams/c.yaml')).toBe('name: C\n');
    expect(await draft.readText('teams/b.yaml')).toBe('name: B\n');
    expect(client.requests - afterHead).toBe(4);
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
    // The commits' own snapshots came from the saves; only the first tree was ever read.
    const trees = () => seen.map(repoPath).filter((p) => p.startsWith('/git/trees/'));
    expect(trees()).toHaveLength(1);
    await backend.snapshotAt(head);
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

  it('does not bring back a discard that happened between the head check and the ref update', async () => {
    let beforeSwap: (() => Promise<unknown>) | undefined;
    const { backend, client } = await setup((fetch) => async (request) => {
      const hook = beforeSwap;
      if (hook && new URL(request.url).pathname === '/graphql') {
        beforeSwap = undefined;
        await hook();
      }
      return fetch(request);
    });
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const draft = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'verworfen',
      writes: [{ path: 'teams/weg.yaml', content: 'name: Weg\n' }],
      deletes: [],
    });
    // Another editor discards the draft (a reset BACKWARDS to main) while this save is underway.
    // A fast-forward check would accept the save, since main is an ancestor of the new commit.
    const other = new GitHubBackend({ client });
    beforeSwap = () => other.resetBranch('draft/erika', main);
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: draft,
        author: AUTHOR,
        message: 'danach',
        writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
        deletes: [],
      }),
    ).rejects.toBeInstanceOf(StaleBranchError);
    expect(await backend.head('draft/erika')).toBe(main);
    const snapshot = (await backend.snapshot('draft/erika'))!;
    expect(await snapshot.readText('teams/weg.yaml')).toBeUndefined();
    expect(await snapshot.readText('teams/neu.yaml')).toBeUndefined();
  });

  it('remembers heads only in a scoped view and re-reads the head before a commit', async () => {
    const { backend, client } = await setup();
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const view = backend.scoped();
    expect(await view.head('draft/erika')).toBe(main);
    const before = client.requests;
    expect(await view.head('draft/erika')).toBe(main);
    expect(client.requests).toBe(before);
    // The unscoped backend always asks.
    await backend.head('draft/erika');
    expect(client.requests).toBe(before + 1);

    // Someone else saves; the view still shows its head, but its commit checks the real one.
    const moved = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'anderswo',
      writes: [{ path: 'teams/x.yaml', content: 'name: X\n' }],
      deletes: [],
    });
    expect(await view.head('draft/erika')).toBe(main);
    await expect(
      view.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'veraltet',
        writes: [{ path: 'teams/y.yaml', content: 'name: Y\n' }],
        deletes: [],
      }),
    ).rejects.toBeInstanceOf(StaleBranchError);
    // A failed ref-changing call forgets what the view knew.
    const asked = client.requests;
    expect(await view.head('draft/erika')).toBe(moved);
    expect(client.requests).toBe(asked + 1);

    // A reset is remembered with its target.
    await view.resetBranch('draft/erika', main);
    const afterReset = client.requests;
    expect(await view.head('draft/erika')).toBe(main);
    expect(await view.head('main')).toBe(main);
    expect(client.requests).toBe(afterReset + 1);
  });

  it('asks for matching refs without a trailing slash and keeps only the prefix', async () => {
    const { backend, seen } = await setup();
    await backend.createBranch('draft/erika', 'main');
    expect(await backend.branches('draft/', 'main')).toEqual([{ name: 'draft/erika', ahead: 0 }]);
    expect(seen.map(repoPath)).toContain('/git/matching-refs/heads/draft');
  });

  it('publishes only to main', async () => {
    const { backend } = await setup();
    await backend.createBranch('draft/erika', 'main');
    await backend.createBranch('draft/max', 'main');
    const head = (await backend.head('draft/erika'))!;
    await expect(backend.merge('draft/erika', head, 'draft/max')).rejects.toThrow();
  });

  it('refuses a compare whose files or commits GitHub may have cut short', async () => {
    const { backend } = await setup((fetch) => async (request) => {
      const response = await fetch(request);
      const path = new URL(request.url).pathname;
      if (request.method !== 'GET' || !path.includes('/compare/')) return response;
      const body = (await response.json()) as Record<string, unknown>;
      const commits = Array.isArray(body.commits) ? body.commits : [];
      return new Response(
        JSON.stringify({
          ...body,
          commits: Array.from({ length: 250 }, () => commits[0]),
          files: manyFiles(300),
        }),
        { status: 200 },
      );
    });
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
      deletes: [],
    });
    await expect(backend.diff('main', 'draft/erika')).rejects.toThrow();
    await expect(backend.log('main', 'draft/erika')).rejects.toThrow();
  });

  // GitHub lists at most 100 files per page of a commit (the fake as well): 150 needs two pages,
  // 301 needs four.
  it.each([150, 301])('reads every page of the files of a commit with %i files', async (count) => {
    const { backend, seen } = await setup();
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const paths = Array.from(
      { length: count },
      (_, i) => `media/viele/f${String(i).padStart(3, '0')}.txt`,
    );
    const last = paths.at(-1)!;
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'viele',
      writes: paths.map((path, i) => ({ path, content: `${i}\n` })),
      deletes: [],
    });
    const before = seen.length;
    const [latest] = await backend.history('draft/erika', { limit: 1 });
    expect(latest?.files).toHaveLength(count);
    const pages = seen
      .slice(before)
      .map((request) => new URL(request.url))
      .filter((url) => url.pathname.endsWith(`/commits/${head}`));
    expect(pages.map((url) => url.searchParams.get('per_page'))).toEqual(pages.map(() => '100'));
    expect(pages).toHaveLength(Math.floor(count / 100) + 1);
    expect(
      await backend.history('draft/erika', { limit: 3, path: last, follow: true }),
    ).toMatchObject([{ id: head, files: [{ status: 'A', path: last }] }]);
    expect(await backend.formerPaths('draft/erika', last)).toEqual([last]);
    const changes = await backend.changesOf(head);
    expect(changes).toHaveLength(count);
    expect(changes.at(-1)).toMatchObject({ path: last, before: undefined });
    expect((await backend.log('main', 'draft/erika', last)).map((c) => c.id)).toEqual([head]);
  });

  it.each([
    ['RATE_LIMITED', 'rate-limit'],
    ['FORBIDDEN', 'forbidden'],
  ] as const)('reports a GraphQL refusal of type %s as an outage', async (type, reason) => {
    const { backend } = await setup(
      (fetch) => async (request) =>
        new URL(request.url).pathname === '/graphql'
          ? new Response(
              JSON.stringify({
                data: { updateRefs: null },
                errors: [{ type, message: 'refs/heads/draft/erika geheim' }],
              }),
              { status: 200 },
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
        writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
        deletes: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackendUnavailableError);
    expect((error as BackendUnavailableError).diagnostics?.reason).toBe(reason);
    expect(JSON.stringify(error) + String(error)).not.toMatch(/geheim|erika/);
    expect(await backend.head('draft/erika')).toBe(parent);
  });

  it.each([409, 422])(
    "turns a %i of the ref update into a plain refusal without GitHub's message",
    async (status) => {
      const { backend } = await setup(
        (fetch) => async (request) =>
          new URL(request.url).pathname === '/graphql'
            ? new Response(JSON.stringify({ message: 'refs/heads/draft/erika geheim' }), {
                status,
              })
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
          writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
          deletes: [],
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(StaleBranchError);
      expect(error).not.toBeInstanceOf(BackendUnavailableError);
      expect(String(error)).toContain(String(status));
      expect(JSON.stringify(error) + String(error)).not.toMatch(/geheim|erika/);
      expect(await backend.head('draft/erika')).toBe(parent);
    },
  );

  it('reports a 409 of the ref update after the branch moved as a stale branch', async () => {
    let other: GitHubBackend | undefined;
    const { backend, fake } = await setup((fetch) => async (request) => {
      if (new URL(request.url).pathname !== '/graphql') return fetch(request);
      // Someone else saves first; GitHub then refuses ours.
      const head = (await other!.head('draft/erika'))!;
      await other!.commit({
        branch: 'draft/erika',
        expectedParent: head,
        author: AUTHOR,
        message: 'b',
        writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }],
        deletes: [],
      });
      return new Response(JSON.stringify({ message: 'geheim' }), { status: 409 });
    });
    other = new GitHubBackend({
      client: new GitHubClient({ repo: fake.repo, token: async () => 't', fetch: fake.fetch }),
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
    ).rejects.toBeInstanceOf(StaleBranchError);
  });

  it('gives a scoped view its own client and shares the caches with it', async () => {
    const { backend, fake } = await setup();
    // Warm the shared caches: the snapshot of main and its blob.
    const kiga = await (await backend.snapshot('main'))!.readText('teams/kiga.yaml');
    const seen: string[] = [];
    const tokens: string[] = [];
    const perRequest = new GitHubClient({
      repo: fake.repo,
      token: async () => 'request-token',
      fetch: (request) => {
        seen.push(`${request.method} ${repoPath(request).replace(/[0-9a-f]{40}/g, '<sha>')}`);
        tokens.push(request.headers.get('authorization')!);
        return fake.fetch(request);
      },
    });
    const view = backend.scoped({ client: perRequest });
    expect(await (await view.snapshot('main'))!.readText('teams/kiga.yaml')).toBe(kiga);
    // Only the head is asked, with the view's client; tree and blob come from the shared cache.
    expect(seen).toEqual(['GET /git/ref/heads/main']);
    expect(tokens).toEqual(['Bearer request-token']);
    // A view of the view keeps that client.
    await view.scoped().head('main');
    expect(seen).toHaveLength(2);
  });

  it('deletes a branch that is already gone without an error', async () => {
    const { backend } = await setup();
    await backend.createBranch('draft/erika', 'main');
    await backend.deleteBranch('draft/erika');
    await expect(backend.deleteBranch('draft/erika')).resolves.toBeUndefined();
    await expect(backend.scoped().deleteBranch('draft/niemand')).resolves.toBeUndefined();
    expect(await backend.head('draft/erika')).toBeUndefined();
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
        request.method === 'PATCH' ||
        request.method === 'DELETE' ||
        new URL(request.url).pathname === '/graphql'
          ? notFound()
          : fetch(request),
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
      ['a neutral run', { status: 'completed', conclusion: 'neutral' }, { state: 'ok' }],
      ['a skipped run', { status: 'completed', conclusion: 'skipped' }, { state: 'ok' }],
      [
        'a cancelled run',
        { status: 'completed', conclusion: 'cancelled' },
        { state: 'failed', log: '' },
      ],
      [
        'a timed out run',
        { status: 'completed', conclusion: 'timed_out' },
        { state: 'failed', log: '' },
      ],
      [
        'a run waiting for action',
        { status: 'completed', conclusion: 'action_required' },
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
