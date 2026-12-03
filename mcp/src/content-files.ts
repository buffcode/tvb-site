import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  REDIRECTS_FILE,
  collections,
  splitFrontmatter,
  type CollectionName,
  type ContentSource,
  type Redirect,
} from '@tvb/schema';
import { parse, stringify } from 'yaml';

/** An entry as stored in the file: frontmatter or YAML data, plus the Markdown body. */
export interface RawEntry {
  data: Record<string, unknown>;
  body: string;
}

function extension(collection: CollectionName): string {
  return collections[collection].format === 'yaml' ? '.yaml' : '.md';
}

export function entryPath(collection: CollectionName, id: string): string {
  return `${collection}/${id}${extension(collection)}`;
}

function parseData(text: string): Record<string, unknown> {
  const value: unknown = parse(text);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function serializeEntry(collection: CollectionName, entry: RawEntry): string {
  const yaml = stringify(entry.data, { lineWidth: 0 });
  if (collections[collection].format === 'yaml') return yaml;
  return `---\n${yaml}---\n\n${entry.body.trim()}\n`;
}

export async function readEntry(
  source: ContentSource,
  collection: CollectionName,
  id: string,
): Promise<RawEntry | undefined> {
  const text = await source.readText(entryPath(collection, id));
  if (text === undefined) return undefined;
  if (collections[collection].format === 'yaml') return { data: parseData(text), body: '' };
  const parts = splitFrontmatter(text);
  if (!parts) return { data: {}, body: text };
  return { data: parseData(parts.frontmatter), body: parts.body.replace(/^(\r?\n)+/, '') };
}

/** Writes the entry and returns its path relative to `dir`. */
export async function writeEntry(
  dir: string,
  collection: CollectionName,
  id: string,
  entry: RawEntry,
): Promise<string> {
  const path = entryPath(collection, id);
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), serializeEntry(collection, entry));
  return path;
}

export async function listIds(
  source: ContentSource,
  collection: CollectionName,
): Promise<string[]> {
  const ext = extension(collection);
  const entries = (await source.list(collection)) ?? [];
  return entries
    .filter((entry) => entry.kind === 'file' && entry.name.endsWith(ext))
    .map((entry) => entry.name.slice(0, -ext.length))
    .toSorted();
}

/** The redirects stored in `redirects.yaml`; none if the file is absent or not a list. */
export async function readRedirects(source: ContentSource): Promise<Redirect[]> {
  const text = await source.readText(REDIRECTS_FILE);
  if (text === undefined) return [];
  const value: unknown = parse(text);
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Redirect[] => {
    const { from, to } = (item ?? {}) as Record<string, unknown>;
    return typeof from === 'string' && typeof to === 'string' ? [{ from, to }] : [];
  });
}

/** A YAML file of the content root (`navigation.yaml`, `home.yaml`); undefined when it is absent. */
export async function readRootFile(source: ContentSource, file: string): Promise<unknown> {
  const text = await source.readText(file);
  return text === undefined ? undefined : parse(text);
}

/** Writes a YAML file of the content root and returns its path. */
export async function writeRootFile(dir: string, file: string, data: unknown): Promise<string> {
  await writeFile(join(dir, file), stringify(data, { lineWidth: 0 }));
  return file;
}

export async function writeRedirects(dir: string, list: readonly Redirect[]): Promise<string> {
  await writeFile(
    join(dir, REDIRECTS_FILE),
    list.length === 0 ? '[]\n' : stringify(list, { lineWidth: 0 }),
  );
  return REDIRECTS_FILE;
}
