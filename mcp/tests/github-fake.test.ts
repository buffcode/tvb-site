import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GitHubClient, GitHubConflict } from '../src/github/client.ts';
import { githubFake } from './github-fake.ts';

const run = promisify(execFile);
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SHA = /^[0-9a-f]{40}$/;

/** The headers GitHubClient sends; the fake refuses requests without them. */
const HEADERS = {
  Authorization: 'Bearer test-token',
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'tvb-mcp',
};

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()));
});

/** A fake whose bare repo is removed after the test, plus a raw JSON caller. */
async function setup(options: { template?: string } = {}) {
  const fake = await githubFake(options);
  cleanup.push(fake.close);
  const base = `https://api.github.com/repos/${fake.repo.owner}/${fake.repo.repo}`;
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = HEADERS,
  ) => {
    const init: RequestInit = { method, headers: { ...headers } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await fake.fetch(
      new Request(path.startsWith('https://') ? path : `${base}${path}`, init),
    );
    const text = await response.text();
    // oxlint-disable-next-line typescript/no-explicit-any -- JSON of the fake, shapes vary per endpoint
    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as any };
  };
  const mainSha = async (): Promise<string> =>
    (await call('GET', '/git/ref/heads/main')).body.object.sha;
  /** A commit on top of `parent` writing `files` (text), via blobs/trees/commits. */
  const commitFiles = async (
    parent: string,
    files: Record<string, string | null>,
    message = 'Änderung',
  ): Promise<string> => {
    const parentTree = (await call('GET', `/git/commits/${parent}`)).body.tree.sha;
    const tree = await call('POST', '/git/trees', {
      base_tree: parentTree,
      tree: Object.entries(files).map(([path, content]) =>
        content === null
          ? { path, mode: '100644', type: 'blob', sha: null }
          : { path, mode: '100644', type: 'blob', content },
      ),
    });
    expect(tree.status).toBe(201);
    const commit = await call('POST', '/git/commits', {
      message,
      tree: tree.body.sha,
      parents: [parent],
      author: { name: 'Erika Muster', email: 'erika@example.org' },
    });
    expect(commit.status).toBe(201);
    return commit.body.sha;
  };
  return { ...fake, call, mainSha, commitFiles };
}

describe('githubFake', () => {
  it('creates a ref, a blob, a tree and a commit, moves the ref and reads the tree back', async () => {
    const { call, mainSha } = await setup();
    const main = await mainSha();
    expect(main).toMatch(SHA);

    const created = await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      ref: 'refs/heads/draft/erika',
      object: { sha: main, type: 'commit' },
    });
    expect(
      (await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main })).body,
    ).toMatchObject({ message: 'Reference already exists' });

    const bytes = new Uint8Array([0, 1, 2, 255]);
    const blob = await call('POST', '/git/blobs', {
      content: Buffer.from(bytes).toString('base64'),
      encoding: 'base64',
    });
    expect(blob.status).toBe(201);
    expect(blob.body.sha).toMatch(SHA);

    const base = await call('GET', `/git/commits/${main}`);
    expect(base.body).toMatchObject({ sha: main, tree: { sha: expect.stringMatching(SHA) } });
    const tree = await call('POST', '/git/trees', {
      base_tree: base.body.tree.sha,
      tree: [
        { path: 'media/x.bin', mode: '100644', type: 'blob', sha: blob.body.sha },
        { path: 'teams/test.yaml', mode: '100644', type: 'blob', content: 'name: Test\n' },
        { path: 'teams/kiga.yaml', mode: '100644', type: 'blob', sha: null },
      ],
    });
    expect(tree.status).toBe(201);

    const commit = await call('POST', '/git/commits', {
      message: 'Mannschaft: Test (test)',
      tree: tree.body.sha,
      parents: [main],
      author: { name: 'Erika Muster', email: 'erika@example.org' },
    });
    expect(commit.status).toBe(201);
    expect(commit.body).toMatchObject({
      message: 'Mannschaft: Test (test)',
      tree: { sha: tree.body.sha },
      parents: [{ sha: main }],
      author: { name: 'Erika Muster', email: 'erika@example.org' },
    });
    expect(commit.body.author.date).toMatch(ISO_UTC);

    const moved = await call('PATCH', '/git/refs/heads/draft/erika', {
      sha: commit.body.sha,
      force: false,
    });
    expect(moved.status).toBe(200);
    expect((await call('GET', '/git/ref/heads/draft/erika')).body.object.sha).toBe(commit.body.sha);

    const read = await call('GET', `/git/trees/${commit.body.sha}?recursive=1`);
    expect(read.status).toBe(200);
    // Like GitHub, a tree read by commit id answers with the id it was asked for, not the tree's.
    expect(read.body).toMatchObject({ sha: commit.body.sha, truncated: false });
    expect((await call('GET', `/git/trees/${tree.body.sha}`)).body.sha).toBe(tree.body.sha);
    const entries = read.body.tree as { path: string; sha: string }[];
    const byPath = new Map(entries.map((e) => [e.path, e]));
    expect(byPath.get('teams')).toMatchObject({ mode: '040000', type: 'tree' });
    expect(byPath.get('teams')).not.toHaveProperty('size');
    expect(byPath.get('teams/test.yaml')).toMatchObject({
      mode: '100644',
      type: 'blob',
      size: 11,
      sha: expect.stringMatching(SHA),
    });
    expect(byPath.get('media/x.bin')).toMatchObject({ sha: blob.body.sha, size: 4 });
    expect(byPath.has('teams/kiga.yaml')).toBe(false);

    const text = await call('GET', `/git/blobs/${byPath.get('teams/test.yaml')!.sha}`);
    expect(text.body).toMatchObject({ encoding: 'base64', size: 11 });
    expect(Buffer.from(text.body.content, 'base64').toString('utf8')).toBe('name: Test\n');
    const binary = await call('GET', `/git/blobs/${blob.body.sha}`);
    expect(new Uint8Array(Buffer.from(binary.body.content, 'base64'))).toEqual(bytes);
  });

  it('refuses a non-forced update to a commit that does not descend from the ref', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const main = await mainSha();
    await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main });
    const ahead = await commitFiles(main, { 'teams/a.yaml': 'name: A\n' });
    expect(
      (await call('PATCH', '/git/refs/heads/draft/erika', { sha: ahead, force: false })).status,
    ).toBe(200);
    const sibling = await commitFiles(main, { 'teams/b.yaml': 'name: B\n' });

    const refused = await call('PATCH', '/git/refs/heads/draft/erika', {
      sha: sibling,
      force: false,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toBe('Update is not a fast forward');
    expect((await call('GET', '/git/ref/heads/draft/erika')).body.object.sha).toBe(ahead);

    const forced = await call('PATCH', '/git/refs/heads/draft/erika', {
      sha: sibling,
      force: true,
    });
    expect(forced.status).toBe(200);
    expect((await call('GET', '/git/ref/heads/draft/erika')).body.object.sha).toBe(sibling);
  });

  it('moves refs with GraphQL updateRefs only while they point at beforeOid', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const repo = await call('GET', '');
    expect(repo.status).toBe(200);
    const repositoryId = repo.body.node_id as string;
    expect(repositoryId).toMatch(/\S/);
    const main = await mainSha();
    await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main });
    const a = await commitFiles(main, { 'teams/a.yaml': 'name: A\n' });
    const b = await commitFiles(a, { 'teams/b.yaml': 'name: B\n' });
    const sibling = await commitFiles(main, { 'teams/c.yaml': 'name: C\n' });
    const mutation =
      'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }';
    const update = (refUpdates: unknown[], id = repositoryId) =>
      call('POST', 'https://api.github.com/graphql', {
        query: mutation,
        variables: { input: { repositoryId: id, refUpdates } },
      });
    const draft = async () => (await call('GET', '/git/ref/heads/draft/erika')).body.object.sha;
    const name = 'refs/heads/draft/erika';

    const moved = await update([{ name, beforeOid: main, afterOid: a }]);
    expect(moved.status).toBe(200);
    expect(moved.body.errors).toBeUndefined();
    expect(moved.body.data).toEqual({ updateRefs: { clientMutationId: null } });
    expect(await draft()).toBe(a);

    // beforeOid no longer matches (the ref is at a, not main): refused, the ref stays.
    const stale = await update([{ name, beforeOid: main, afterOid: b }]);
    expect(stale.status).toBe(200);
    expect(stale.body.errors).toHaveLength(1);
    expect(stale.body.data).toEqual({ updateRefs: null });
    expect(await draft()).toBe(a);

    // Not a fast-forward without force; with force it moves.
    expect((await update([{ name, beforeOid: a, afterOid: sibling }])).body.errors).toHaveLength(1);
    expect(await draft()).toBe(a);
    expect(
      (await update([{ name, beforeOid: a, afterOid: sibling, force: true }])).body.errors,
    ).toBeUndefined();
    expect(await draft()).toBe(sibling);

    // Another repository id, or a mutation the fake does not know, is an error.
    expect(
      (await update([{ name, beforeOid: sibling, afterOid: main, force: true }], 'R_x')).body
        .errors,
    ).toHaveLength(1);
    const unknown = await call('POST', 'https://api.github.com/graphql', {
      query: '{ viewer { login } }',
    });
    expect(unknown.body.errors).toHaveLength(1);
    expect(await draft()).toBe(sibling);
  });

  it('pages the files of a commit, 30 by default and at most 100 per page', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const files = Object.fromEntries(
      Array.from({ length: 201 }, (_, i) => [
        `media/viele/f${String(i).padStart(3, '0')}.txt`,
        `${i}\n`,
      ]),
    );
    const sha = await commitFiles(await mainSha(), files);
    expect((await call('GET', `/commits/${sha}`)).body.files).toHaveLength(30);
    expect((await call('GET', `/commits/${sha}?per_page=300`)).body.files).toHaveLength(100);
    const third = await call('GET', `/commits/${sha}?per_page=100&page=3`);
    expect(third.body.files.map((f: { filename: string }) => f.filename)).toEqual([
      'media/viele/f200.txt',
    ]);
    expect((await call('GET', `/commits/${sha}?per_page=100&page=4`)).body.files).toEqual([]);
  });

  it('serialises concurrent updates so only one of two racing fast-forwards wins', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const main = await mainSha();
    const a = await commitFiles(main, { 'teams/a.yaml': 'name: A\n' });
    const b = await commitFiles(main, { 'teams/b.yaml': 'name: B\n' });
    const results = await Promise.all([
      call('PATCH', '/git/refs/heads/main', { sha: a, force: false }),
      call('PATCH', '/git/refs/heads/main', { sha: b, force: false }),
    ]);
    expect(results.map((r) => r.status).toSorted()).toEqual([200, 422]);
  });

  it('lists matching refs, deletes refs and answers 404/422 for missing ones', async () => {
    const { call, mainSha } = await setup();
    const main = await mainSha();
    await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main });
    await call('POST', '/git/refs', { ref: 'refs/heads/draft/max', sha: main });
    await call('POST', '/git/refs', { ref: 'refs/heads/drafty', sha: main });

    const matching = await call('GET', '/git/matching-refs/heads/draft/');
    expect(matching.status).toBe(200);
    expect(matching.body.map((r: { ref: string }) => r.ref)).toEqual([
      'refs/heads/draft/erika',
      'refs/heads/draft/max',
    ]);
    expect((await call('GET', '/git/matching-refs/heads/nichts/')).body).toEqual([]);

    expect((await call('DELETE', '/git/refs/heads/draft/max')).status).toBe(204);
    expect((await call('GET', '/git/ref/heads/draft/max')).status).toBe(404);
    expect((await call('DELETE', '/git/refs/heads/draft/max')).status).toBe(422);
    expect((await call('PATCH', '/git/refs/heads/draft/max', { sha: main })).status).toBe(422);
    expect(
      (await call('POST', '/git/refs', { ref: 'refs/heads/x', sha: 'f'.repeat(40) })).status,
    ).toBe(422);
  });

  it('compares branches like GitHub, with renames and the merge base', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const main = await mainSha();
    const kiga = (await call('GET', `/git/trees/${main}?recursive=1`)).body.tree.find(
      (e: { path: string }) => e.path === 'teams/kiga.yaml',
    );
    const kigaText = Buffer.from(
      (await call('GET', `/git/blobs/${kiga.sha}`)).body.content,
      'base64',
    ).toString('utf8');
    await call('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: main });
    const first = await commitFiles(main, { 'teams/neu.yaml': 'name: Neu\n' }, 'neu');
    const second = await commitFiles(
      first,
      { 'teams/kiga.yaml': null, 'teams/kinder.yaml': kigaText, 'teams/neu.yaml': 'name: X\n' },
      'umbenannt',
    );
    await call('PATCH', '/git/refs/heads/draft/erika', { sha: second });

    const compare = await call('GET', '/compare/main...draft/erika');
    expect(compare.status).toBe(200);
    expect(compare.body).toMatchObject({
      status: 'ahead',
      ahead_by: 2,
      behind_by: 0,
      total_commits: 2,
      merge_base_commit: { sha: main },
    });
    expect(compare.body.commits.map((c: { sha: string }) => c.sha)).toEqual([first, second]);
    expect(compare.body.commits[0].commit.message).toBe('neu');
    expect(compare.body.commits[0].commit.author.date).toMatch(ISO_UTC);
    const files = compare.body.files.map(
      (f: { filename: string; status: string; previous_filename?: string }) => ({
        filename: f.filename,
        status: f.status,
        previous_filename: f.previous_filename,
      }),
    );
    expect(
      files.toSorted((a: { filename: string }, b: { filename: string }) =>
        a.filename.localeCompare(b.filename),
      ),
    ).toEqual([
      { filename: 'teams/kinder.yaml', status: 'renamed', previous_filename: 'teams/kiga.yaml' },
      { filename: 'teams/neu.yaml', status: 'added', previous_filename: undefined },
    ]);

    const behind = await call('GET', `/compare/draft/erika...main`);
    expect(behind.body).toMatchObject({ status: 'behind', ahead_by: 0, behind_by: 2, files: [] });
    const sideways = await commitFiles(main, { 'teams/c.yaml': 'name: C\n' });
    expect((await call('GET', `/compare/${sideways}...draft/erika`)).body).toMatchObject({
      status: 'diverged',
      ahead_by: 2,
      behind_by: 1,
    });
    expect((await call('GET', `/compare/main...main`)).body).toMatchObject({
      status: 'identical',
      files: [],
      commits: [],
    });
    expect((await call('GET', '/compare/main...nirgends')).status).toBe(404);
  });

  it('lists commits newest first, filtered by path, and shows one commit with its files', async () => {
    const { call, mainSha, commitFiles } = await setup();
    const main = await mainSha();
    const first = await commitFiles(main, { 'teams/neu.yaml': 'name: Neu\n' }, 'neu');
    const second = await commitFiles(first, { 'teams/kiga.yaml': null }, 'weg');
    await call('PATCH', '/git/refs/heads/main', { sha: second });

    const all = await call('GET', '/commits?sha=main&per_page=2');
    expect(all.body.map((c: { sha: string }) => c.sha)).toEqual([second, first]);
    const byPath = await call('GET', '/commits?sha=main&path=teams/neu.yaml&per_page=10');
    expect(byPath.body.map((c: { sha: string }) => c.sha)).toEqual([first]);
    expect((await call('GET', '/commits?sha=main&per_page=10')).body.at(-1).sha).toBe(main);

    const one = await call('GET', `/commits/${second.slice(0, 7)}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({
      sha: second,
      parents: [{ sha: first }],
      commit: { message: 'weg', author: { name: 'Erika Muster', email: 'erika@example.org' } },
      files: [{ filename: 'teams/kiga.yaml', status: 'removed' }],
    });
    expect(one.body.commit.author.date).toMatch(ISO_UTC);
    expect((await call('GET', '/commits/main')).body.sha).toBe(second);
    expect((await call('GET', `/commits/${'f'.repeat(40)}`)).status).toBe(422);
    const root = await call('GET', `/commits/${main}?per_page=100`);
    expect(root.body.parents).toEqual([]);
    expect(root.body.files).toContainEqual(
      expect.objectContaining({ filename: 'teams/kiga.yaml', status: 'added' }),
    );
    expect(root.body.files.every((f: { status: string }) => f.status === 'added')).toBe(true);
  });

  it('puts a merge commit on main', async () => {
    const { call, mainSha, addMergeCommitToMain } = await setup();
    const before = await mainSha();
    const merge = await addMergeCommitToMain();
    expect(await mainSha()).toBe(merge);
    const commit = await call('GET', `/commits/${merge}`);
    expect(commit.body.parents).toHaveLength(2);
    expect((await call('GET', `/compare/${before}...main`)).body.ahead_by).toBe(3);
  });

  it('answers check runs from setCheckRun and an empty list otherwise', async () => {
    const { call, mainSha, setCheckRun } = await setup();
    const main = await mainSha();
    expect((await call('GET', `/commits/${main}/check-runs?check_name=build`)).body).toEqual({
      total_count: 0,
      check_runs: [],
    });
    setCheckRun(main, { status: 'in_progress' });
    expect(
      (await call('GET', `/commits/${main}/check-runs?check_name=build`)).body.check_runs,
    ).toMatchObject([{ name: 'build', head_sha: main, status: 'in_progress', conclusion: null }]);
    setCheckRun(main, {
      status: 'completed',
      conclusion: 'failure',
      output: { summary: 'Fehler', text: 'Zeile 3' },
    });
    expect((await call('GET', `/commits/${main}/check-runs`)).body).toMatchObject({
      total_count: 1,
      check_runs: [
        {
          status: 'completed',
          conclusion: 'failure',
          output: { summary: 'Fehler', text: 'Zeile 3' },
        },
      ],
    });
    expect(
      (await call('GET', `/commits/${main}/check-runs?check_name=andere`)).body.total_count,
    ).toBe(0);
    expect((await call('GET', `/commits/${'f'.repeat(40)}/check-runs`)).status).toBe(422);
  });

  it('mints an installation token, needs a bearer token everywhere and 404s anything else', async () => {
    const { call } = await setup();
    const token = await call('POST', 'https://api.github.com/app/installations/42/access_tokens');
    expect(token.status).toBe(201);
    expect(token.body.token).toMatch(/^ghs_/);
    const expires = Date.parse(token.body.expires_at) - Date.now();
    expect(expires).toBeGreaterThan(59 * 60_000);
    expect(expires).toBeLessThanOrEqual(60 * 60_000);
    expect(token.body.expires_at).toMatch(ISO_UTC);

    const without = (name: string) =>
      Object.fromEntries(Object.entries(HEADERS).filter(([key]) => key !== name));
    expect(
      (await call('GET', '/git/ref/heads/main', undefined, without('Authorization'))).status,
    ).toBe(401);
    expect(
      (
        await call('GET', '/git/ref/heads/main', undefined, {
          ...HEADERS,
          Authorization: 'token x',
        })
      ).status,
    ).toBe(401);
    for (const name of ['Accept', 'X-GitHub-Api-Version', 'User-Agent']) {
      expect((await call('GET', '/git/ref/heads/main', undefined, without(name))).status).toBe(400);
    }
    expect(
      (
        await call('GET', '/git/ref/heads/main', undefined, {
          ...HEADERS,
          'X-GitHub-Api-Version': '2099-01-01',
        })
      ).status,
    ).toBe(400);
    expect((await call('GET', '/git/ref/heads/%E0%A4%A')).status).toBe(404);
    expect((await call('GET', '/issues')).status).toBe(404);
    expect(
      (await call('GET', 'https://api.github.com/repos/someone/else/git/ref/heads/main')).status,
    ).toBe(404);
  });

  it('works through GitHubClient and seeds from another template', async () => {
    const template = await mkdtemp(join(tmpdir(), 'tvb-fake-template-'));
    cleanup.push(() => rm(template, { recursive: true, force: true }));
    const file = join(template, 'teams', 'eins.yaml');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'name: Eins\n');
    const fake = await setup({ template });
    const client = new GitHubClient({
      repo: fake.repo,
      token: async () => 'test-token',
      fetch: fake.fetch,
    });
    const ref = await client.request<{ object: { sha: string } }>('GET', '/git/ref/heads/main');
    const tree = await client.request<{ tree: { path: string }[] }>(
      'GET',
      `/git/trees/${ref!.object.sha}?recursive=1`,
    );
    expect(tree!.tree.map((e) => e.path)).toEqual(['teams', 'teams/eins.yaml']);
    expect(await client.request('GET', '/git/ref/heads/draft/nobody')).toBeUndefined();
    await expect(
      client.request('POST', '/git/refs', { ref: 'refs/heads/main', sha: ref!.object.sha }),
    ).rejects.toBeInstanceOf(GitHubConflict);
    const { stdout } = await run('git', ['--git-dir', fake.bareDir, 'log', '--format=%an', 'main']);
    expect(stdout.trim()).toBe('Vorlage');
  });

  it('deletes only file paths and refuses an entry with both content and sha', async () => {
    const { call, mainSha } = await setup();
    const main = await mainSha();
    const baseTree = (await call('GET', `/git/commits/${main}`)).body.tree.sha;
    const tree = (entry: Record<string, unknown>) =>
      call('POST', '/git/trees', { base_tree: baseTree, tree: [entry] });

    expect((await tree({ path: 'teams', mode: '040000', type: 'tree', sha: null })).status).toBe(
      422,
    );
    expect((await tree({ path: 'teams', mode: '100644', type: 'blob', sha: null })).status).toBe(
      422,
    );
    expect(
      (await tree({ path: 'teams/nirgends.yaml', mode: '100644', type: 'blob', sha: null })).status,
    ).toBe(422);
    const blob = (await call('POST', '/git/blobs', { content: 'x\n', encoding: 'utf-8' })).body.sha;
    expect(
      (await tree({ path: 'teams/a.yaml', mode: '100644', type: 'blob', sha: blob, content: 'y' }))
        .status,
    ).toBe(422);
    expect(
      (await tree({ path: 'teams/a.yaml', mode: '100644', type: 'blob', sha: null, content: 'y' }))
        .status,
    ).toBe(422);
    expect(
      (await tree({ path: 'teams/kiga.yaml', mode: '100644', type: 'blob', sha: null })).status,
    ).toBe(201);
  });

  it('refuses to delete the default branch', async () => {
    const { call, mainSha } = await setup();
    const main = await mainSha();
    expect((await call('DELETE', '/git/refs/heads/main')).status).toBe(422);
    expect(await mainSha()).toBe(main);
  });

  it('keeps commit messages exactly as sent', async () => {
    const { call, mainSha } = await setup();
    const main = await mainSha();
    const tree = (await call('GET', `/git/commits/${main}`)).body.tree.sha;
    for (const message of ['ohne Zeilenende', 'Betreff\n\nText\n', 'zwei\n\n']) {
      const created = await call('POST', '/git/commits', {
        message,
        tree,
        parents: [main],
        author: { name: 'Erika Muster', email: 'erika@example.org' },
      });
      expect(created.body.message).toBe(message);
      expect((await call('GET', `/git/commits/${created.body.sha}`)).body.message).toBe(message);
      expect((await call('GET', `/commits/${created.body.sha}`)).body.commit.message).toBe(message);
    }
  });

  it('ignores git environment variables of the test process and removes itself on close', async () => {
    const saved = process.env.GIT_OBJECT_DIRECTORY;
    process.env.GIT_OBJECT_DIRECTORY = '/nonexistent/objects';
    try {
      const { call, mainSha, commitFiles, bareDir, close } = await setup();
      const head = await commitFiles(await mainSha(), { 'teams/a.yaml': 'name: A\n' });
      expect((await call('GET', `/commits/${head}`)).status).toBe(200);
      await close();
      await expect(access(dirname(bareDir))).rejects.toThrow();
    } finally {
      if (saved === undefined) delete process.env.GIT_OBJECT_DIRECTORY;
      else process.env.GIT_OBJECT_DIRECTORY = saved;
    }
  });
});
