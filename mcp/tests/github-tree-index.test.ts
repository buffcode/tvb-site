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
    const listing = async (commit: string) => {
      const treeSha = (await get<{ tree: { sha: string } }>(`/git/commits/${commit}`)).tree.sha;
      const tree = await get<{ tree: IndexEntry[] }>(`/git/trees/${treeSha}?recursive=1`);
      return indexTree(treeSha, tree.tree);
    };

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

    const baseIndex = await listing(base);
    const fresh = await listing(head);
    const written: WrittenBlob[] = await Promise.all(
      writes.map(async ({ path, content }) => {
        const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
        const mode = path === 'bin/run.sh' ? '100755' : '100644';
        return { path, mode, sha: await gitBlobSha(data), size: data.length };
      }),
    );
    expect(plain(deriveIndex(baseIndex, fresh.sha, written, deletes))).toEqual(plain(fresh));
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
});
