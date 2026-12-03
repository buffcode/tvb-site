import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PublishError } from '../src/content-repo.ts';
import { git } from '../src/git.ts';
import { createTestPoc } from './helpers.ts';

describe('ContentRepo', () => {
  it('creates the draft worktree once, on draft/<slug> from main', async () => {
    const { repo, contentDir } = await createTestPoc();
    expect(await repo.hasDraft()).toBe(false);
    const dir = await repo.ensureDraft();
    expect(dir).toBe(repo.draftDir);
    expect(await repo.ensureDraft()).toBe(dir);
    expect(await git(dir, ['branch', '--show-current'])).toBe('draft/erika-muster');
    expect(await repo.head()).toBe(await git(contentDir, ['rev-parse', 'main']));
  });

  it('commits with the editor as author and the MCP as committer', async () => {
    const { repo } = await createTestPoc();
    const dir = await repo.ensureDraft();
    await writeFile(join(dir, 'README.md'), '# Test\n');
    const sha = await repo.commit(['README.md'], 'Seite: Test');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const log = await git(dir, ['log', '-1', '--format=%an <%ae>|%cn <%ce>|%s']);
    expect(log).toBe('Erika Muster <erika@example.org>|TVB MCP <mcp@localhost>|Seite: Test');
    expect(await repo.changes()).toEqual(['Seite: Test']);
  });

  it('lists draft branches with the commits not yet on main', async () => {
    const { repo, contentDir } = await createTestPoc();
    expect(await repo.listDrafts()).toEqual([]);
    const dir = await repo.ensureDraft();
    expect(await repo.listDrafts()).toEqual([{ branch: 'draft/erika-muster', ahead: 0 }]);
    await writeFile(join(dir, 'README.md'), '# Test\n');
    await repo.commit(['README.md'], 'Seite: Test');
    await git(contentDir, ['branch', 'feature/other', 'main']);
    expect(await repo.listDrafts()).toEqual([{ branch: 'draft/erika-muster', ahead: 1 }]);
  });

  it('returns null when nothing changed', async () => {
    const { repo } = await createTestPoc();
    await repo.ensureDraft();
    expect(await repo.commit(['AGENTS.md'], 'nichts')).toBeNull();
  });

  it('restores tracked files and removes new ones', async () => {
    const { repo } = await createTestPoc();
    const dir = await repo.ensureDraft();
    const original = await readFile(join(dir, 'AGENTS.md'), 'utf8');
    await writeFile(join(dir, 'AGENTS.md'), 'kaputt');
    await writeFile(join(dir, 'README.md'), 'neu');
    await git(dir, ['add', '--', 'README.md']);
    await repo.restore(['AGENTS.md', 'README.md']);
    expect(await readFile(join(dir, 'AGENTS.md'), 'utf8')).toBe(original);
    await expect(readFile(join(dir, 'README.md'))).rejects.toThrow();
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });

  it('publishes by fast-forwarding main, and discards back to main', async () => {
    const { repo, contentDir } = await createTestPoc();
    const dir = await repo.ensureDraft();
    await writeFile(join(dir, 'README.md'), '# Test\n');
    await repo.commit(['README.md'], 'Seite: Test');
    await repo.publish(await repo.head());
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(await repo.head());
    expect(await readFile(join(contentDir, 'README.md'), 'utf8')).toBe('# Test\n');
    expect(await repo.changes()).toEqual([]);

    await writeFile(join(dir, 'README.md'), '# Anders\n');
    await repo.commit(['README.md'], 'Seite: Anders');
    await writeFile(join(dir, 'unversioniert.txt'), 'neu');
    await repo.discard();
    await expect(readFile(join(dir, 'unversioniert.txt'))).rejects.toThrow();
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
    expect(await repo.head()).toBe(await git(contentDir, ['rev-parse', 'main']));
  });

  it('refuses to publish when main moved on', async () => {
    const { repo, contentDir } = await createTestPoc();
    const dir = await repo.ensureDraft();
    await writeFile(join(dir, 'README.md'), 'Entwurf\n');
    await repo.commit(['README.md'], 'Entwurf');
    await writeFile(join(contentDir, 'AGENTS.md'), 'Live geändert\n');
    await git(contentDir, ['commit', '-q', '-am', 'live', '--author', 'X <x@example.org>']);
    await expect(repo.publish(await repo.head())).rejects.toBeInstanceOf(PublishError);
  });

  it('refuses to publish a head that is no longer the draft head', async () => {
    const { repo, contentDir } = await createTestPoc();
    const dir = await repo.ensureDraft();
    await writeFile(join(dir, 'README.md'), 'Eins\n');
    const checked = await repo.commit(['README.md'], 'Eins');
    await writeFile(join(dir, 'README.md'), 'Zwei\n');
    await repo.commit(['README.md'], 'Zwei');
    const mainBefore = await git(contentDir, ['rev-parse', 'main']);
    await expect(repo.publish(checked ?? '')).rejects.toThrow(/während der Prüfung geändert/);
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(mainBefore);
  });

  it('lists only the files the draft changed, also after live moved on', async () => {
    const { repo, contentDir } = await createTestPoc();
    const dir = await repo.ensureDraft();
    await writeFile(join(dir, 'teams/kiga.yaml'), 'name: KiGa\n');
    await repo.commit(['teams/kiga.yaml'], 'Entwurf');
    await writeFile(join(contentDir, 'teams/damen-1.yaml'), 'name: Damen\n');
    await git(contentDir, ['commit', '-q', '-am', 'Live', '--author', 'L <l@localhost>']);
    expect(await repo.changes()).toEqual(['Entwurf']);
    expect(await repo.changedFiles()).toEqual([{ status: 'M', path: 'teams/kiga.yaml' }]);
  });
});
