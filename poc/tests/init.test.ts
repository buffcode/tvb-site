import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { initPoc } from '../src/init.ts';
import { writeStatus } from '../src/status.ts';

const TEMPLATE = resolve(import.meta.dirname, '../../content-template');

describe('initPoc', () => {
  it('creates the content repo from the template on main with one commit', async () => {
    const pocDir = join(await mkdtemp(join(tmpdir(), 'tvb-init-')), '.poc');
    await initPoc(pocDir, TEMPLATE);
    const content = join(pocDir, 'content');
    expect(await git(content, ['branch', '--show-current'])).toBe('main');
    expect(await git(content, ['log', '--format=%s'])).toBe('Vorlage aus content-template');
    expect(await git(content, ['status', '--porcelain'])).toBe('');
    expect(await readFile(join(content, 'AGENTS.md'), 'utf8')).toContain('Redaktionsregeln');
  });

  it('refuses to overwrite, and starts over with reset', async () => {
    const pocDir = join(await mkdtemp(join(tmpdir(), 'tvb-init-')), '.poc');
    await initPoc(pocDir, TEMPLATE);
    await expect(initPoc(pocDir, TEMPLATE)).rejects.toThrow('--reset');
    await initPoc(pocDir, TEMPLATE, { reset: true });
    expect(await git(join(pocDir, 'content'), ['rev-list', '--count', 'HEAD'])).toBe('1');
  });
});

describe('writeStatus', () => {
  it('writes the status file named after the branch', async () => {
    const pocDir = await mkdtemp(join(tmpdir(), 'tvb-status-'));
    await writeStatus(pocDir, 'draft/erika-muster', { commit: 'abc', state: 'ok', updatedAt: 'x' });
    const status = JSON.parse(
      await readFile(join(pocDir, 'status', 'draft-erika-muster.json'), 'utf8'),
    );
    expect(status).toEqual({ commit: 'abc', state: 'ok', updatedAt: 'x' });
  });
});
