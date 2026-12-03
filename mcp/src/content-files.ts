import {
  REDIRECTS_FILE,
  collections,
  splitFrontmatter,
  type CollectionName,
  type ContentSource,
  type Redirect,
} from '@tvb/schema';
import { parse, stringify } from 'yaml';
import type { FileWrite } from './backend.ts';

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

/** The file of an entry, ready to commit. */
export function entryWrite(collection: CollectionName, id: string, entry: RawEntry): FileWrite {
  return { path: entryPath(collection, id), content: serializeEntry(collection, entry) };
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

/** A YAML file of the content root, ready to commit. */
export function rootFileWrite(file: string, data: unknown): FileWrite {
  return { path: file, content: stringify(data, { lineWidth: 0 }) };
}

/** `redirects.yaml` with `list`, ready to commit. */
export function redirectsWrite(list: readonly Redirect[]): FileWrite {
  return {
    path: REDIRECTS_FILE,
    content: list.length === 0 ? '[]\n' : stringify(list, { lineWidth: 0 }),
  };
}
