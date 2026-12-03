import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PublishError } from '../src/content-repo.ts';
import { git } from '../src/git.ts';
import { createTestPoc } from './helpers.ts';

type Poc = Awaited<ReturnType<typeof createTestPoc>>;

/** Commits `content` as `path` on the draft, as the tools do; returns the new head. */
async function commitFile(poc: Poc, path: string, content: string, message: string) {
  return poc.backend.commit({
    branch: poc.repo.branch,
    expectedParent: await poc.repo.head(),
    author: poc.ctx.author,
    message,
    writes: [{ path, content }],
    deletes: [],
  });
}

describe('ContentRepo', () => {
  it('creates the draft worktree once, on draft/<slug> from main', async () => {
    const { repo, contentDir, draftDir, ensureDraft } = await createTestPoc();
    expect(await repo.hasDraft()).toBe(false);
    const dir = await ensureDraft();
    expect(dir).toBe(draftDir);
    expect(await ensureDraft()).toBe(dir);
    expect(await git(dir, ['branch', '--show-current'])).toBe('draft/erika-muster');
    expect(await repo.head()).toBe(await git(contentDir, ['rev-parse', 'main']));
  });

  it('commits with the editor as author and the MCP as committer', async () => {
    const poc = await createTestPoc();
    const { repo } = poc;
    const dir = await poc.ensureDraft();
    const sha = await commitFile(poc, 'README.md', '# Test\n', 'Seite: Test');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const log = await git(dir, ['log', '-1', '--format=%an <%ae>|%cn <%ce>|%s']);
    expect(log).toBe('Erika Muster <erika@example.org>|TVB MCP <mcp@localhost>|Seite: Test');
    expect(await repo.changes()).toEqual(['Seite: Test']);
  });

  it('lists draft branches with the commits not yet on main', async () => {
    const poc = await createTestPoc();
    const { repo, contentDir } = poc;
    expect(await repo.listDrafts()).toEqual([]);
    await poc.ensureDraft();
    expect(await repo.listDrafts()).toEqual([{ branch: 'draft/erika-muster', ahead: 0 }]);
    await commitFile(poc, 'README.md', '# Test\n', 'Seite: Test');
    await git(contentDir, ['branch', 'feature/other', 'main']);
    expect(await repo.listDrafts()).toEqual([{ branch: 'draft/erika-muster', ahead: 1 }]);
  });

  it('publishes by fast-forwarding main, and discards back to main', async () => {
    const poc = await createTestPoc();
    const { repo, contentDir } = poc;
    const dir = await poc.ensureDraft();
    await commitFile(poc, 'README.md', '# Test\n', 'Seite: Test');
    await repo.publish(await repo.head());
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(await repo.head());
    expect(await readFile(join(contentDir, 'README.md'), 'utf8')).toBe('# Test\n');
    expect(await repo.changes()).toEqual([]);

    await commitFile(poc, 'README.md', '# Anders\n', 'Seite: Anders');
    await writeFile(join(dir, 'unversioniert.txt'), 'neu');
    await repo.discard();
    await expect(readFile(join(dir, 'unversioniert.txt'))).rejects.toThrow();
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
    expect(await repo.head()).toBe(await git(contentDir, ['rev-parse', 'main']));
  });

  it('refuses to publish when main moved on', async () => {
    const poc = await createTestPoc();
    const { repo, contentDir } = poc;
    await poc.ensureDraft();
    await commitFile(poc, 'README.md', 'Entwurf\n', 'Entwurf');
    await writeFile(join(contentDir, 'AGENTS.md'), 'Live geändert\n');
    await git(contentDir, ['commit', '-q', '-am', 'live', '--author', 'X <x@example.org>']);
    await expect(repo.publish(await repo.head())).rejects.toBeInstanceOf(PublishError);
  });

  it('refuses to publish a head that is no longer the draft head', async () => {
    const poc = await createTestPoc();
    const { repo, contentDir } = poc;
    await poc.ensureDraft();
    const checked = await commitFile(poc, 'README.md', 'Eins\n', 'Eins');
    await commitFile(poc, 'README.md', 'Zwei\n', 'Zwei');
    const mainBefore = await git(contentDir, ['rev-parse', 'main']);
    await expect(repo.publish(checked ?? '')).rejects.toThrow(/während der Prüfung geändert/);
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(mainBefore);
  });

  it('lists only the files the draft changed, also after live moved on', async () => {
    const poc = await createTestPoc();
    const { repo, contentDir } = poc;
    await poc.ensureDraft();
    await commitFile(poc, 'teams/kiga.yaml', 'name: KiGa\n', 'Entwurf');
    await writeFile(join(contentDir, 'teams/damen-1.yaml'), 'name: Damen\n');
    await git(contentDir, ['commit', '-q', '-am', 'Live', '--author', 'L <l@localhost>']);
    expect(await repo.changes()).toEqual(['Entwurf']);
    expect(await repo.changedFiles()).toEqual([{ status: 'M', path: 'teams/kiga.yaml' }]);
  });
});
