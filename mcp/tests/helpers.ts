import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Config, Editor } from '../src/config.ts';
import { ContentRepo } from '../src/content-repo.ts';
import { draftSnapshot, type ToolContext } from '../src/context.ts';
import { git } from '../src/git.ts';
import { LocalGitBackend } from '../src/local-backend.ts';
import { LocalUploadStore } from '../src/local-uploads.ts';
import type { UploadRecord } from '../src/upload-store.ts';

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
  const { repo, backend, ctx } = contextFor(config);
  const draftDir = join(pocDir, 'drafts', editor.slug);
  /** Creates the editor's draft from live if needed; returns its working tree. */
  const ensureDraft = async (): Promise<string> => {
    await draftSnapshot(ctx);
    return draftDir;
  };
  return { pocDir, contentDir, draftDir, ensureDraft, config, repo, backend, ctx };
}

/** Repo, backend and tool context for `config`, pushing to `config.contentRemote` when set. */
export function contextFor(config: Config, options: { pushTimeoutMs?: number } = {}) {
  const remote = config.contentRemote;
  const backend = new LocalGitBackend(config.pocDir, { remote, ...options });
  const repo = new ContentRepo(backend, config.editor);
  const ctx: ToolContext = {
    config,
    repo,
    backend,
    author: { name: config.editor.name, email: config.editor.email },
    uploads: new LocalUploadStore(config.pocDir),
  };
  return { repo, backend, ctx };
}

/** A new upload record for `forEditor` in `pocDir`, as `request_upload` makes one. */
export async function createUpload(pocDir: string, forEditor: Editor, now = new Date()) {
  const store = new LocalUploadStore(pocDir, () => now);
  const id = await store.create(forEditor.email);
  return (await store.record(id)) as UploadRecord;
}
