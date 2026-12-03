import {
  COLLECTION_NAMES,
  collections,
  type CollectionName,
  type ContentSource,
} from '@tvb/schema';
import type { ChangedFile } from './backend.ts';
import { readEntry } from './content-files.ts';
import { draftSnapshot, type ToolContext } from './context.ts';

const ENTRY_PATH = /^([a-z]+)\/([a-z0-9-]+)\.(?:md|yaml)$/;
const ROOT_FILE_LABELS: Record<string, string> = {
  'redirects.yaml': 'Weiterleitungen',
  'navigation.yaml': 'Menü',
  'home.yaml': 'Startseite',
};
const STATE = { A: 'neu', M: 'geändert', D: 'entfernt', R: 'umbenannt' } as const;

interface EntryChange {
  file: ChangedFile;
  collection: CollectionName;
  id: string;
  oldId?: string;
  media: string[];
}

export function parseEntry(path: string): { collection: CollectionName; id: string } | undefined {
  const match = ENTRY_PATH.exec(path);
  const collection = match?.[1];
  const id = match?.[2];
  if (!collection || !id || !(COLLECTION_NAMES as readonly string[]).includes(collection)) {
    return undefined;
  }
  return { collection: collection as CollectionName, id };
}

async function titleOf(
  live: ContentSource | undefined,
  draft: ContentSource,
  change: EntryChange,
): Promise<string> {
  const deleted = change.file.status === 'D';
  const source = deleted ? live : draft;
  let entry = source
    ? await readEntry(source, change.collection, change.id).catch(() => undefined)
    : undefined;
  if (!entry && change.file.status === 'R' && change.oldId && live) {
    entry = await readEntry(live, change.collection, change.oldId).catch(() => undefined);
  }
  const title = entry?.data.title ?? entry?.data.name;
  return typeof title === 'string' ? title : change.id;
}

/** One line per changed entry (state, kind, title, id) with its media files; loose files get a `Datei` line. */
export async function describeChanges(ctx: ToolContext): Promise<string[]> {
  const files = await ctx.repo.changedFiles();
  const entries: EntryChange[] = [];
  const loose: ChangedFile[] = [];
  for (const file of files) {
    const parsed = parseEntry(file.path);
    if (parsed) {
      const old = file.oldPath ? parseEntry(file.oldPath) : undefined;
      entries.push({ file, ...parsed, oldId: old?.id, media: [] });
    } else {
      loose.push(file);
    }
  }
  const unattached: ChangedFile[] = [];
  for (const file of loose) {
    const stem = /^media\/(.+)\.[a-z0-9]+$/.exec(file.path)?.[1];
    const owner = stem
      ? entries
          .filter((entry) => stem === entry.id || stem.startsWith(`${entry.id}-`))
          .toSorted((a, b) => b.id.length - a.id.length)[0]
      : undefined;
    if (owner) owner.media.push(file.path);
    else unattached.push(file);
  }
  const live = await ctx.backend.snapshot('main');
  const draft = await draftSnapshot(ctx);
  const lines: string[] = [];
  for (const change of entries) {
    const label = collections[change.collection].label;
    const title = await titleOf(live, draft, change);
    const id =
      change.file.status === 'R' && change.oldId ? `${change.oldId} → ${change.id}` : change.id;
    const media = change.media.length > 0 ? `; Datei: ${change.media.join(', ')}` : '';
    lines.push(`- ${STATE[change.file.status]}: ${label} „${title}“ (${id})${media}`);
  }
  for (const file of unattached) {
    const what = ROOT_FILE_LABELS[file.path] ?? `Datei ${file.path}`;
    lines.push(`- ${STATE[file.status]}: ${what}`);
  }
  return lines;
}
