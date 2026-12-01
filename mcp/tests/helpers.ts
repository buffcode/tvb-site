import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Config, Editor } from '../src/config.ts';
import { ContentRepo } from '../src/content-repo.ts';
import { git } from '../src/git.ts';

export const TEMPLATE_DIR = resolve(import.meta.dirname, '../../content-template');

export const editor: Editor = {
  name: 'Erika Muster',
  email: 'erika@example.org',
  slug: 'erika-muster',
};

/** A fresh .poc directory whose content repo is the template on branch main. */
export async function createTestPoc() {
  const pocDir = await mkdtemp(join(tmpdir(), 'tvb-poc-'));
  const contentDir = join(pocDir, 'content');
  await cp(TEMPLATE_DIR, contentDir, { recursive: true });
  await git(contentDir, ['init', '-q', '-b', 'main']);
  await git(contentDir, ['add', '-A']);
  await git(contentDir, [
    'commit',
    '-q',
    '-m',
    'Vorlage',
    '--author',
    'Vorlage <vorlage@localhost>',
  ]);
  const config: Config = {
    editor,
    pocDir,
    previewUrl: 'http://127.0.0.1:4411/',
    liveUrl: 'http://127.0.0.1:4410/',
    uploadUrl: 'http://127.0.0.1:4412/u/',
  };
  const repo = new ContentRepo(pocDir, editor);
  return { pocDir, contentDir, config, repo, ctx: { config, repo } };
}
