import { parse as parseYaml } from 'yaml';
import type { ZodError } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { markdownSchema } from './markdown.ts';
import { ID_PATTERN, MEDIA_FILE_PATTERN } from './primitives.ts';
import { SourceUnavailableError, type ContentSource, type SourceEntry } from './source.ts';
import { checkReferences, checkRequiredPages } from './references.ts';
import { HOME_FILE, homeSchema, checkHome } from './home.ts';
import { NAVIGATION_FILE, checkNavigation, navigationSchema } from './navigation.ts';
import { REDIRECTS_FILE, checkRedirects, redirectListSchema } from './redirects.ts';
import {
  ALLOWED_ROOT_ENTRIES,
  ROOT_FILES,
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
  src: ContentSource,
  name: string,
  issues: ContentIssue[],
): Promise<SourceEntry[] | undefined> {
  try {
    return await src.list(name);
  } catch (error) {
    if (error instanceof SourceUnavailableError) throw error;
    issues.push({ file: name, path: '', message: 'Ordner nicht lesbar' });
    return undefined;
  }
}

async function loadCollection(
  src: ContentSource,
  name: CollectionName,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const { format, schema } = collections[name];
  const extension = format === 'yaml' ? '.yaml' : '.md';
  const entries = await listFolder(src, name, issues); // a missing folder means "no entries"
  if (!entries) return;
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `${name}/${entry.name}`;
    if (entry.kind === 'symlink') {
      issues.push({ file, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      continue;
    }
    if (entry.kind !== 'file' || !entry.name.endsWith(extension)) {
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
    const size = await src.size(file);
    if (size === undefined) {
      issues.push({ file, path: '', message: 'Datei nicht lesbar' });
      continue;
    }
    if (size > MAX_FILE_BYTES) {
      issues.push({ file, path: '', message: 'Datei ist zu groß (max. 256 KB)' });
      continue;
    }
    const text = await src.readText(file);
    if (text === undefined) {
      issues.push({ file, path: '', message: 'Datei nicht lesbar' });
      continue;
    }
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

async function loadMedia(
  src: ContentSource,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const entries = await listFolder(src, 'media', issues);
  if (!entries) return;
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const file = `media/${entry.name}`;
    if (entry.kind === 'symlink') {
      issues.push({ file, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      continue;
    }
    if (entry.kind !== 'file' || !MEDIA_FILE_PATTERN.test(entry.name)) {
      issues.push({ file, path: '', message: 'Ungültiger Dateiname oder Dateityp in media/' });
      continue;
    }
    store.media.push(file);
  }
}

/** Reads and parses a YAML file of the content root; undefined (with an issue) when unusable or absent. */
async function readRootYaml(
  src: ContentSource,
  file: string,
  issues: ContentIssue[],
): Promise<{ data: unknown } | undefined> {
  let size: number | undefined;
  try {
    size = await src.size(file);
  } catch (error) {
    if (error instanceof SourceUnavailableError) throw error;
    issues.push({ file, path: '', message: 'Datei nicht lesbar' });
    return undefined;
  }
  if (size === undefined) return undefined; // optional file
  if (size > MAX_FILE_BYTES) {
    issues.push({ file, path: '', message: 'Datei ist zu groß (max. 256 KB)' });
    return undefined;
  }
  let text: string | undefined;
  try {
    text = await src.readText(file);
  } catch (error) {
    if (error instanceof SourceUnavailableError) throw error;
    text = undefined;
  }
  if (text === undefined) {
    issues.push({ file, path: '', message: 'Datei nicht lesbar' });
    return undefined;
  }
  try {
    return { data: parseYaml(text, { maxAliasCount: 20 }) };
  } catch (error) {
    issues.push({ file, path: '', message: `YAML-Fehler: ${(error as Error).message}` });
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function loadRedirects(
  src: ContentSource,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const file = REDIRECTS_FILE;
  const read = await readRootYaml(src, file, issues);
  if (!read) return;
  const data = read.data ?? [];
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

async function loadNavigation(
  src: ContentSource,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const read = await readRootYaml(src, NAVIGATION_FILE, issues);
  if (!read) return;
  const data = read.data ?? {};
  if (!isRecord(data)) {
    issues.push({
      file: NAVIGATION_FILE,
      path: '',
      message: 'Erwartet wird eine Zuordnung mit "main:" und optional "footer:"',
    });
    return;
  }
  const result = navigationSchema.safeParse(data);
  if (result.success) store.navigation = result.data;
  else issues.push(...zodIssues(NAVIGATION_FILE, result.error));
}

async function loadHome(
  src: ContentSource,
  store: ContentStore,
  issues: ContentIssue[],
): Promise<void> {
  const read = await readRootYaml(src, HOME_FILE, issues);
  if (!read) return;
  const data = read.data ?? {};
  if (!isRecord(data)) {
    issues.push({
      file: HOME_FILE,
      path: '',
      message: 'Erwartet wird eine Zuordnung mit "sections:"',
    });
    return;
  }
  const result = homeSchema.safeParse(data);
  if (result.success) store.home = result.data;
  else issues.push(...zodIssues(HOME_FILE, result.error));
}

/** Loads and validates a content tree. Throws SourceUnavailableError when the source is down. */
export async function loadContent(src: ContentSource): Promise<LoadResult> {
  let rootEntries: SourceEntry[] | undefined;
  try {
    rootEntries = await src.list('');
  } catch (error) {
    if (error instanceof SourceUnavailableError) throw error;
    rootEntries = undefined;
  }
  if (!rootEntries) {
    return {
      ok: false,
      issues: [{ file: '.', path: '', message: 'Inhaltsordner nicht gefunden' }],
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
    } else if (entry.kind === 'symlink') {
      issues.push({ file: entry.name, path: '', message: 'Symbolische Links sind nicht erlaubt' });
      unusable.add(entry.name);
    } else if (FOLDER_NAMES.has(entry.name) && entry.kind !== 'directory') {
      issues.push({ file: entry.name, path: '', message: 'Muss ein Ordner sein' });
      unusable.add(entry.name);
    } else if ((ROOT_FILES as readonly string[]).includes(entry.name) && entry.kind !== 'file') {
      issues.push({ file: entry.name, path: '', message: 'Muss eine Datei sein' });
      unusable.add(entry.name);
    }
  }
  for (const name of COLLECTION_NAMES) {
    if (!unusable.has(name)) await loadCollection(src, name, store, issues);
  }
  if (!unusable.has('media')) await loadMedia(src, store, issues);
  if (!unusable.has(REDIRECTS_FILE)) await loadRedirects(src, store, issues);
  if (!unusable.has(NAVIGATION_FILE)) await loadNavigation(src, store, issues);
  if (!unusable.has(HOME_FILE)) await loadHome(src, store, issues);
  issues.push(
    ...checkReferences(store),
    ...checkRequiredPages(store),
    ...checkRedirects(store),
    ...checkNavigation(store),
    ...checkHome(store),
  );
  return issues.length === 0 ? { ok: true, store } : { ok: false, issues };
}

export function formatIssues(issues: ContentIssue[]): string {
  return issues
    .map((issue) => `${issue.file}${issue.path ? ` → ${issue.path}` : ''}: ${issue.message}`)
    .join('\n');
}
