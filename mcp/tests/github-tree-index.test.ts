import type { ContentSource } from '@tvb/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { GitHubClient } from '../src/github/client.ts';
import {
  deriveIndex,
  gitBlobSha,
  indexTree,
  type IndexEntry,
  type TreeIndex,
  type WrittenBlob,
} from '../src/github/tree-index.ts';
import { GitHubBackend } from '../src/github-backend.ts';
import { githubFake, type GitHubFake } from './github-fake.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

const fakes: GitHubFake[] = [];
afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

/** An index as plain sorted data, so two indexes compare regardless of insertion order. */
const plain = (index: TreeIndex) => ({
  sha: index.sha,
  entries: [...index.entries].toSorted(([a], [b]) => (a < b ? -1 : 1)),
  children: [...index.children].toSorted(([a], [b]) => (a < b ? -1 : 1)),
});

/** Every folder listing, size and text of a source, walked from the root. */
async function walk(source: ContentSource, folder = ''): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const entry of (await source.list(folder)) ?? []) {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    out.push([path, entry.kind]);
    if (entry.kind === 'directory') out.push(...(await walk(source, path)));
    else out.push([await source.size(path), await source.readText(path)]);
  }
  return out;
}

/** A written blob for the pure index tests; its id does not matter there. */
const blob = (path: string): WrittenBlob => ({ path, mode: '100644', sha: 'b3', size: 1 });

/** A small seeded PRNG, so the random saves are the same on every run. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The index of a commit as GitHub lists it. */
async function listing(client: GitHubClient, commit: string): Promise<TreeIndex> {
  const get = async <T>(path: string) => (await client.request<T>('GET', path))!;
  const treeSha = (await get<{ tree: { sha: string } }>(`/git/commits/${commit}`)).tree.sha;
  const tree = await get<{ tree: IndexEntry[] }>(`/git/trees/${treeSha}?recursive=1`);
  return indexTree(treeSha, tree.tree);
}

/** A fake with the draft `draft/erika`, a client recording request paths and a backend. */
async function github() {
  const fake = await githubFake();
  fakes.push(fake);
  const paths: string[] = [];
  const client = new GitHubClient({
    repo: fake.repo,
    token: async () => 'test-token',
    fetch: (request) => {
      paths.push(new URL(request.url).pathname);
      return fake.fetch(request);
    },
  });
  const backend = new GitHubBackend({ client });
  await backend.createBranch('draft/erika', 'main');
  return { client, backend, paths };
}

describe('tree index', () => {
  it('computes git blob ids', async () => {
    // `git hash-object --stdin` of 'hello\n' and of nothing
    expect(await gitBlobSha(new TextEncoder().encode('hello\n'))).toBe(
      'ce013625030ba8dba906f756967f9e9ca394464a',
    );
    expect(await gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });

  it('derives the index a save makes, equal to the one GitHub lists afterwards', async () => {
    const fake = await githubFake();
    fakes.push(fake);
    const paths: string[] = [];
    const client = new GitHubClient({
      repo: fake.repo,
      token: async () => 'test-token',
      fetch: (request) => {
        paths.push(new URL(request.url).pathname);
        return fake.fetch(request);
      },
    });
    const get = async <T>(path: string) => (await client.request<T>('GET', path))!;

    // A base with an executable file, two symlinks and a folder holding a single file.
    const main = (await get<{ object: { sha: string } }>('/git/ref/heads/main')).object.sha;
    const mainTree = (await get<{ tree: { sha: string } }>(`/git/commits/${main}`)).tree.sha;
    const baseTree = (await client.write<{ sha: string }>('POST', '/git/trees', {
      base_tree: mainTree,
      tree: [
        { path: 'bin/run.sh', mode: '100755', type: 'blob', content: 'echo alt\n' },
        { path: 'link', mode: '120000', type: 'blob', content: 'teams/kiga.yaml' },
        { path: 'link2', mode: '120000', type: 'blob', content: 'teams/kiga.yaml' },
        { path: 'alt/nur.yaml', mode: '100644', type: 'blob', content: 'name: Nur\n' },
        { path: 'tief/a/eins.yaml', mode: '100644', type: 'blob', content: 'name: Eins\n' },
        { path: 'tief/a/zwei.yaml', mode: '100644', type: 'blob', content: 'name: Zwei\n' },
      ],
    }))!.sha;
    const base = (await client.write<{ sha: string }>('POST', '/git/commits', {
      message: 'Basis',
      tree: baseTree,
      parents: [main],
      author: AUTHOR,
    }))!.sha;
    await client.write('POST', '/git/refs', { ref: 'refs/heads/draft/erika', sha: base });

    const backend = new GitHubBackend({ client });
    const bytes = new Uint8Array([0, 255, 10]);
    const writes = [
      { path: 'neu/tief/x.yaml', content: 'name: X\n' },
      { path: 'bin/run.sh', content: 'echo neu\n' },
      { path: 'link2', content: 'kein Link mehr\n' },
      { path: 'media/b.bin', content: bytes },
    ];
    const deletes = ['alt/nur.yaml', 'tief/a/eins.yaml'];
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: base,
      author: AUTHOR,
      message: 'Änderung',
      writes,
      deletes,
    });

    const baseIndex = await listing(client, base);
    const fresh = await listing(client, head);
    const written: WrittenBlob[] = await Promise.all(
      writes.map(async ({ path, content }) => {
        const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
        const mode = path === 'bin/run.sh' ? '100755' : '100644';
        return { path, mode, sha: await gitBlobSha(data), size: data.length };
      }),
    );
    expect(plain(deriveIndex(baseIndex, fresh.sha, written, deletes)!)).toEqual(plain(fresh));
    expect(fresh.entries.get('bin/run.sh')?.mode).toBe('100755');
    expect(fresh.entries.has('alt')).toBe(false);
    expect(fresh.entries.get('link')?.mode).toBe('120000');
    expect(fresh.entries.get('link2')?.mode).toBe('100644');

    // The backend reads its own save from the derived index: no commit or tree request, and the
    // same content a fresh backend reads from GitHub.
    const before = paths.length;
    const derivedWalk = await walk(await backend.snapshotAt(head));
    const asked = paths.slice(before);
    expect(asked.filter((path) => /\/git\/(trees|commits)\//.test(path))).toEqual([]);
    expect(asked.some((path) => path.includes('/git/blobs/'))).toBe(true);
    expect(derivedWalk).toEqual(await walk(await new GitHubBackend({ client }).snapshotAt(head)));
  });

  it('derives nothing when a file replaces a folder or a folder a file', () => {
    const base = indexTree('t0', [
      { path: 'a', mode: '100644', type: 'blob', sha: 'b1', size: 1 },
      { path: 'd', mode: '040000', type: 'tree' },
      { path: 'd/x', mode: '100644', type: 'blob', sha: 'b2', size: 1 },
    ]);
    expect(deriveIndex(base, 't1', [blob('a/b')], ['a'])).toBeUndefined();
    expect(deriveIndex(base, 't1', [blob('d')], ['d/x'])).toBeUndefined();
    expect(deriveIndex(base, 't1', [blob('d/y')], ['d/x'])).toBeDefined();
  });

  it('matches what GitHub lists over random saves (seeded)', async () => {
    const { client, backend, paths } = await github();
    const random = mulberry32(20261204);
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!;
    // Names that are also folder names, so files and folders collide now and then.
    const folders = ['p', 'p/q', 'p/q/r', 'p/s'];
    const names = ['q', 'r', 'x', 'y'];
    let head = (await backend.head('draft/erika'))!;
    const save = async (writes: { path: string; content: string }[], deletes: string[]) => {
      const baseIndex = await listing(client, head);
      let next: string;
      try {
        next = await backend.commit({
          branch: 'draft/erika',
          expectedParent: head,
          author: AUTHOR,
          message: 'zufall',
          writes,
          deletes,
        });
      } catch {
        return 'refused';
      }
      if (next === head) return 'unchanged';
      const fresh = await listing(client, next);
      const effective = new Map(writes.map((w) => [w.path, w.content]));
      const written = await Promise.all(
        [...effective].map(async ([path, content]) => {
          const data = new TextEncoder().encode(content);
          return { path, mode: '100644', sha: await gitBlobSha(data), size: data.length };
        }),
      );
      const removed = [...new Set(deletes)].filter(
        (path) => !effective.has(path) && baseIndex.entries.get(path)?.type === 'blob',
      );
      const derived = deriveIndex(baseIndex, fresh.sha, written, removed);
      if (derived) expect(plain(derived)).toEqual(plain(fresh));
      // The backend's own snapshot (derived or fetched) reads like a fresh backend's.
      const before = paths.length;
      const own = await walk(await backend.snapshotAt(next), 'p');
      if (derived) {
        expect(paths.slice(before).filter((p) => /\/git\/(trees|commits)\//.test(p))).toEqual([]);
      }
      expect(own).toEqual(await walk(await new GitHubBackend({ client }).snapshotAt(next), 'p'));
      head = next;
      return derived ? 'derived' : 'fetched';
    };

    // A folder emptied over several levels and written into again in the same save.
    await save(
      [
        { path: 'p/q/r/x', content: 'eins\n' },
        { path: 'p/s/x', content: 'zwei\n' },
      ],
      [],
    );
    expect(await save([{ path: 'p/q/y', content: 'drei\n' }], ['p/q/r/x'])).toBe('derived');
    expect(await save([{ path: 'p/s/y', content: 'vier\n' }], ['p/s/x'])).toBe('derived');

    const outcomes = new Map<string, number>();
    for (let round = 0; round < 30; round += 1) {
      const files = [...(await listing(client, head)).entries.values()]
        .filter((entry) => entry.type === 'blob' && entry.path.startsWith('p/'))
        .map((entry) => entry.path);
      const writes = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
        path: `${pick(folders)}/${pick(names)}`,
        content: `${Math.floor(random() * 1000)}\n`,
      }));
      const deletes =
        files.length === 0
          ? []
          : Array.from({ length: Math.floor(random() * 3) }, () => pick(files));
      const outcome = await save(writes, deletes);
      outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
    }
    expect(outcomes.get('derived') ?? 0).toBeGreaterThan(10);
  }, 60_000);

  it('reads the tree again after a save with a lone surrogate in a text', async () => {
    const { client, backend, paths } = await github();
    const parent = (await backend.head('draft/erika'))!;
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: parent,
      author: AUTHOR,
      message: 'kaputt',
      writes: [{ path: 'p/kaputt.txt', content: 'a\uD800b\n' }],
      deletes: [],
    });
    const before = paths.length;
    const text = await (await backend.snapshotAt(head)).readText('p/kaputt.txt');
    expect(paths.slice(before).some((p) => p.includes('/git/trees/'))).toBe(true);
    expect(text).toBe(
      await (await new GitHubBackend({ client }).snapshotAt(head)).readText('p/kaputt.txt'),
    );
  });
});
