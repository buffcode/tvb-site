import { resolve } from 'node:path';
import { slugify } from './slug.ts';

export interface Editor {
  name: string;
  email: string;
  slug: string;
}

export interface Config {
  editor: Editor;
  pocDir: string;
  previewUrl: string;
  liveUrl: string;
  uploadUrl: string;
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
  return {
    editor: parseEditor(env.TVB_EDITOR),
    pocDir: resolve(env.TVB_POC_DIR ?? resolve(repoRoot, '.poc')),
    previewUrl: 'http://127.0.0.1:4411/',
    liveUrl: 'http://127.0.0.1:4410/',
    uploadUrl: 'http://127.0.0.1:4412/u/',
  };
}
