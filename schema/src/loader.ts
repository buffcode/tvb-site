import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { ZodError } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { markdownSchema } from './markdown.ts';
import { ID_PATTERN, MEDIA_FILE_PATTERN } from './primitives.ts';
import { checkReferences, checkRequiredPages } from './references.ts';
import {
  ALLOWED_ROOT_ENTRIES,
  COLLECTION_NAMES,
  collections,
  emptyStore,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

export type LoadResult = { ok: true; store: ContentStore } | { ok: false; issues: ContentIssue[] };

type Parsed = { data: unknown; body: string } | { error: string };

function zodIssues(file: string, error: ZodError, prefix = ''): ContentIssue[] {
  return error.issues.map((issue) => ({
    file,
    path: [prefix, ...issue.path.map(String)].filter(Boolean).join('.'),
    message: issue.message,
  }));
}

function parseYamlText(text: string): unknown {
  return parseYaml(text, { maxAliasCount: 20 }) ?? {};
}

function parseYamlFile(text: string): Parsed {
  try {
    return { data: parseYamlText(text), body: '' };
  } catch (error) {
    return { error: `YAML-Fehler: ${(error as Error).message}` };
  }
}

function parseMarkdownFile(text: string): Parsed {
  const parts = splitFrontmatter(text);
  if (!parts) return { error: 'Kopfbereich mit --- fehlt' };
  try {
    return { data: parseYamlText(parts.frontmatter), body: parts.body };
  } catch (error) {
    return { error: `YAML-Fehler: ${(error as Error).message}` };
  }
}

async function loadCollection(
  root: string,
  name: CollectionName,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const { format, schema } = collections[name];
  const extension = format === 'yaml' ? '.yaml' : '.md';
  let entries;
  try {
    entries = await readdir(join(root, name), { withFileTypes: true });
  } catch {
    return; // a missing collection folder means "no entries"
  }
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `${name}/${entry.name}`;
    if (!entry.isFile() || !entry.name.endsWith(extension)) {
      issues.push({ file, path: '', message: `Nur ${extension}-Dateien erlaubt` });
      continue;
    }
    const id = entry.name.slice(0, -extension.length);
    if (!ID_PATTERN.test(id)) {
      issues.push({
        file,
        path: '',
        message: 'Dateiname: nur Kleinbuchstaben, Ziffern und Bindestriche',
      });
      continue;
    }
    const text = await readFile(join(root, file), 'utf8');
    const parsed = format === 'yaml' ? parseYamlFile(text) : parseMarkdownFile(text);
    if ('error' in parsed) {
      issues.push({ file, path: '', message: parsed.error });
      continue;
    }
    const result = schema.safeParse(parsed.data);
    if (!result.success) {
      issues.push(...zodIssues(file, result.error));
      continue;
    }
    if (format === 'markdown') {
      const body = markdownSchema.safeParse(parsed.body);
      if (!body.success) {
        issues.push(...zodIssues(file, body.error, 'body'));
        continue;
      }
      (store[name] as unknown[]).push({ ...result.data, id, body: parsed.body });
    } else {
      (store[name] as unknown[]).push({ ...result.data, id });
    }
  }
}

async function loadMedia(root: string, store: ContentStore, issues: ContentIssue[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, 'media'), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `media/${entry.name}`;
    if (!entry.isFile() || !MEDIA_FILE_PATTERN.test(entry.name)) {
      issues.push({ file, path: '', message: 'Ungültiger Dateiname oder Dateityp in media/' });
      continue;
    }
    store.media.push(file);
  }
}

export async function loadContent(dir: string): Promise<LoadResult> {
  let rootEntries;
  try {
    rootEntries = await readdir(dir, { withFileTypes: true });
  } catch {
    return {
      ok: false,
      issues: [{ file: dir, path: '', message: 'Inhaltsordner nicht gefunden' }],
    };
  }
  const issues: ContentIssue[] = [];
  const store = emptyStore();
  for (const entry of rootEntries) {
    if (!ALLOWED_ROOT_ENTRIES.has(entry.name)) {
      issues.push({
        file: entry.name,
        path: '',
        message: 'Unbekannte Datei oder unbekannter Ordner',
      });
    }
  }
  for (const name of COLLECTION_NAMES) await loadCollection(dir, name, store, issues);
  await loadMedia(dir, store, issues);
  issues.push(...checkReferences(store), ...checkRequiredPages(store));
  return issues.length === 0 ? { ok: true, store } : { ok: false, issues };
}

export function formatIssues(issues: ContentIssue[]): string {
  return issues
    .map((issue) => `${issue.file}${issue.path ? ` → ${issue.path}` : ''}: ${issue.message}`)
    .join('\n');
}
