import { COLLECTION_NAMES, collections, ID_PATTERN, type CollectionName } from '@tvb/schema';
import { z } from 'zod';
import { entryPath } from '../content-files.ts';
import { join } from 'node:path';
import type { ToolContext } from '../context.ts';
import { git } from '../git.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { saveChanges } from '../save-entry.ts';
import { collectionSchema } from './read.ts';

export const discardEntryShape = {
  collection: collectionSchema,
  id: z.string().describe('ID des Eintrags (siehe list_content oder get_preview)'),
};

export interface DiscardEntryInput {
  collection: CollectionName;
  id: string;
}

/** Paths below `media/` and the entry file that exist at `ref`, as a set. */
async function pathsAt(dir: string, ref: string, paths: string[]): Promise<Set<string>> {
  const out = await git(dir, ['ls-tree', '-r', '--name-only', ref, '--', ...paths]);
  return new Set(out ? out.split('\n') : []);
}

async function blobAt(dir: string, ref: string, path: string): Promise<string | undefined> {
  try {
    return await git(dir, ['rev-parse', `${ref}:${path}`]);
  } catch {
    return undefined;
  }
}

/** Entry ids of one collection at `ref`, to tell `media/<id>-<field>.<ext>` from a longer id's `media/<id>.<ext>`. */
async function idsAt(dir: string, ref: string, collection: CollectionName): Promise<Set<string>> {
  const extension = collections[collection].format === 'yaml' ? '.yaml' : '.md';
  const out = await git(dir, ['ls-tree', '--name-only', ref, `${collection}/`]);
  const names = out ? out.split('\n') : [];
  return new Set(
    names
      .map((name) => name.slice(collection.length + 1))
      .filter((name) => name.endsWith(extension))
      .map((name) => name.slice(0, -extension.length)),
  );
}

/** Puts one entry (its file and its media files) back to its live state inside the draft. */
export async function discardEntry(
  ctx: ToolContext,
  input: DiscardEntryInput,
): Promise<ToolResult> {
  const { collection, id } = input;
  const { label } = collections[collection];
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  if (!(await ctx.repo.hasDraft())) {
    return fail('Es gibt keinen Entwurf, also auch nichts zurückzunehmen.');
  }
  const dir = ctx.repo.draftDir;
  const entry = entryPath(collection, id);

  const live = await pathsAt(dir, 'main', [entry, 'media']);
  const draft = await pathsAt(dir, 'HEAD', [entry, 'media']);
  const otherIds = new Set<string>();
  for (const name of COLLECTION_NAMES) {
    for (const ref of ['main', 'HEAD']) {
      for (const other of await idsAt(dir, ref, name)) otherIds.add(other);
    }
  }
  otherIds.delete(id);
  const belongsToEntry = (path: string): boolean => {
    if (path === entry) return true;
    const stem = /^media\/([^/]+)\.[a-z0-9]+$/.exec(path)?.[1];
    if (!stem) return false;
    if (stem === id) return true;
    return stem.startsWith(`${id}-`) && !otherIds.has(stem);
  };
  const targets = [...new Set([...live, ...draft])].filter(belongsToEntry).toSorted();

  const differing: string[] = [];
  for (const path of targets) {
    if ((await blobAt(dir, 'main', path)) !== (await blobAt(dir, 'HEAD', path))) {
      differing.push(path);
    }
  }
  if (differing.length === 0) {
    return fail(
      `An ${label} "${id}" gibt es keine Änderung gegenüber der Live-Seite. Mit get_preview siehst du die offenen Änderungen.`,
    );
  }

  const renamed = !draft.has(entry) && live.has(entry);
  const result = await saveChanges(ctx, {
    writes: [],
    extraFiles: differing
      .filter((path) => live.has(path))
      .map((path) => ({ path, source: join(ctx.repo.contentDir, path) })),
    removeFiles: differing.filter((path) => !live.has(path)),
    message: `${label}: Änderung an ${id} zurückgenommen`,
    success:
      `Änderung an ${label} "${id}" zurückgenommen; der Eintrag entspricht wieder der Live-Seite. ` +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}`,
  });
  if (result.isError) {
    const log = await git(dir, ['log', '--format=%s', 'main..HEAD']);
    const renameInDraft = log.split('\n').some((subject) => /: ID \S+ → \S+$/.test(subject));
    if (!renameInDraft || !(result.content[0]?.text ?? '').startsWith('Nicht gespeichert')) {
      return result;
    }
    return fail(
      `${result.content[0]?.text ?? ''}\nDiese Änderung hängt mit einer Umbenennung zusammen. Drehe die Umbenennung mit rename_content zurück oder verwirf den ganzen Entwurf mit discard_draft.`,
    );
  }
  if (!renamed) return result;
  return ok(
    `${result.content[0]?.text ?? ''}\nHinweis: Der Eintrag war umbenannt. Die Umbenennung wurde nicht automatisch zurückgenommen; unter der neuen ID gibt es ihn weiter. Bei Bedarf mit discard_entry auch die neue ID zurücknehmen oder rename_content nutzen.`,
  );
}
