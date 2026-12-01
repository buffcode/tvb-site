import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { ZodError } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { markdownSchema } from './markdown.ts';
import { ID_PATTERN, MEDIA_FILE_PATTERN } from './primitives.ts';
import { checkReferences, checkRequiredPages } from './references.ts';
import { REDIRECTS_FILE, checkRedirects, redirectListSchema } from './redirects.ts';
import {
  ALLOWED_ROOT_ENTRIES,
  COLLECTION_NAMES,
  collections,
  emptyStore,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

const FOLDER_NAMES = new Set<string>([...COLLECTION_NAMES, 'media']);
const MAX_FILE_BYTES = 262_144;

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

async function listFolder(
  root: string,
  name: string,
  issues: ContentIssue[],
): Promise<Dirent[] | undefined> {
  try {
    return await readdir(join(root, name), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      issues.push({ file: name, path: '', message: 'Ordner nicht lesbar' });
    }
    return undefined;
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
  const entries = await listFolder(root, name, issues); // a missing folder means "no entries"
  if (!entries) return;
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `${name}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      issues.push({ file, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      continue;
    }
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
    if ((await stat(join(root, file))).size > MAX_FILE_BYTES) {
      issues.push({ file, path: '', message: 'Datei ist zu groß (max. 256 KB)' });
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
  const entries = await listFolder(root, 'media', issues);
  if (!entries) return;
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `media/${entry.name}`;
    if (entry.isSymbolicLink()) {
      issues.push({ file, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      continue;
    }
    if (!entry.isFile() || !MEDIA_FILE_PATTERN.test(entry.name)) {
      issues.push({ file, path: '', message: 'Ungültiger Dateiname oder Dateityp in media/' });
      continue;
    }
    store.media.push(file);
  }
}

async function loadRedirects(
  root: string,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const file = REDIRECTS_FILE;
  let size: number;
  try {
    size = (await stat(join(root, file))).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; // no file: no redirects
    issues.push({ file, path: '', message: 'Datei nicht lesbar' });
    return;
  }
  if (size > MAX_FILE_BYTES) {
    issues.push({ file, path: '', message: 'Datei ist zu groß (max. 256 KB)' });
    return;
  }
  let data: unknown;
  try {
    data = parseYaml(await readFile(join(root, file), 'utf8'), { maxAliasCount: 20 }) ?? [];
  } catch (error) {
    issues.push({ file, path: '', message: `YAML-Fehler: ${(error as Error).message}` });
    return;
  }
  if (!Array.isArray(data)) {
    issues.push({
      file,
      path: '',
      message: 'Erwartet wird eine Liste mit Einträgen der Form "- from: /alt/" und "to: /neu/"',
    });
    return;
  }
  const result = redirectListSchema.safeParse(data);
  if (result.success) store.redirects = result.data;
  else issues.push(...zodIssues(file, result.error));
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
  const unusable = new Set<string>();
  for (const entry of rootEntries) {
    if (!ALLOWED_ROOT_ENTRIES.has(entry.name)) {
      issues.push({
        file: entry.name,
        path: '',
        message: 'Unbekannte Datei oder unbekannter Ordner',
      });
    } else if (entry.isSymbolicLink()) {
      issues.push({ file: entry.name, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      unusable.add(entry.name);
    } else if (FOLDER_NAMES.has(entry.name) && !entry.isDirectory()) {
      issues.push({ file: entry.name, path: '', message: 'Muss ein Ordner sein' });
      unusable.add(entry.name);
    } else if (entry.name === REDIRECTS_FILE && !entry.isFile()) {
      issues.push({ file: entry.name, path: '', message: 'Muss eine Datei sein' });
      unusable.add(entry.name);
    }
  }
  for (const name of COLLECTION_NAMES) {
    if (!unusable.has(name)) await loadCollection(dir, name, store, issues);
  }
  if (!unusable.has('media')) await loadMedia(dir, store, issues);
  if (!unusable.has(REDIRECTS_FILE)) await loadRedirects(dir, store, issues);
  issues.push(...checkReferences(store), ...checkRequiredPages(store), ...checkRedirects(store));
  return issues.length === 0 ? { ok: true, store } : { ok: false, issues };
}

export function formatIssues(issues: ContentIssue[]): string {
  return issues
    .map((issue) => `${issue.file}${issue.path ? ` → ${issue.path}` : ''}: ${issue.message}`)
    .join('\n');
}
