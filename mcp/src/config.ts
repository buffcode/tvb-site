import { resolve } from 'node:path';
import { pagesBranch, pagesUrl } from '@tvb/schema';
import { slugify } from './slug.ts';
import type { Editor, ToolConfig } from './tool-config.ts';

export type { Editor } from './tool-config.ts';

/** The configuration of the local (Node) server: the tools' config plus the poc directory. */
export interface Config extends ToolConfig {
  pocDir: string;
}

const EDITOR = /^\s*([^<>]+?)\s*<([^<>\s@]+@[^<>\s@]+)>\s*$/;
const FORMAT = 'Format: Name <email>';

export function parseEditor(value: string | undefined): Editor {
  if (!value) throw new Error(`TVB_EDITOR fehlt (${FORMAT})`);
  const match = EDITOR.exec(value);
  const name = match?.[1];
  const email = match?.[2];
  const slug = name ? slugify(name) : '';
  if (!name || !email || !slug) throw new Error(`TVB_EDITOR ist ungültig (${FORMAT})`);
  return { name, email, slug };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const editor = parseEditor(env.TVB_EDITOR);
  const host = env.TVB_PAGES_HOST?.trim();
  const draftBranch = pagesBranch(`draft/${editor.slug}`);
  const remote = env.TVB_CONTENT_REMOTE?.trim();
  if (host && !remote) {
    throw new Error(
      'TVB_PAGES_HOST braucht TVB_CONTENT_REMOTE (sonst aktualisiert sich die Online-Vorschau nie).',
    );
  }
  return {
    editor,
    pocDir: resolve(env.TVB_POC_DIR ?? resolve(repoRoot, '.poc')),
    previewUrl: host && draftBranch ? `${pagesUrl(host, draftBranch)}/` : 'http://127.0.0.1:4411/',
    liveUrl: host ? `${pagesUrl(host, 'main')}/` : 'http://127.0.0.1:4410/',
    uploadUrl: 'http://127.0.0.1:4412/u/',
    ...(remote ? { contentRemote: remote } : {}),
  };
}
