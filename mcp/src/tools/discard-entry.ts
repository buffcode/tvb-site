import { collections, ID_PATTERN, type CollectionName, type ContentSource } from '@tvb/schema';
import { z } from 'zod';
import { entryPath } from '../content-files.ts';
import { draftSnapshot, type ToolContext } from '../context.ts';
import { mediaOwner, mediaOwners, mediaRefs, otherOwner } from '../media.ts';
import { fail, ok, resultText, type ToolResult } from '../result.ts';
import { sameBytes } from '../revert.ts';
import { saveChanges, saveFailed, type ExtraFile } from '../save-entry.ts';
import { collectionSchema } from './read.ts';

export const discardEntryShape = {
  collection: collectionSchema,
  id: z.string().describe('ID des Eintrags (siehe list_content oder get_preview)'),
};

export interface DiscardEntryInput {
  collection: CollectionName;
  id: string;
}

/** Those of `paths` that are files in `source`, as a set. */
async function pathsIn(source: ContentSource, paths: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const path of paths) if ((await source.size(path)) !== undefined) found.add(path);
  return found;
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
  const draftSource = await draftSnapshot(ctx);
  const liveSource = await ctx.backend.snapshot('main');
  if (!liveSource) return saveFailed('discardEntry', new Error('Die Live-Seite ist nicht lesbar'));
  const entry = entryPath(collection, id);

  // The entry's media are the files its live and draft versions reference, not files that merely
  // carry its id in the name: another collection may have an entry with the same id. Files that
  // another entry, the menu or the home page of the draft still uses are left alone.
  const owners = await mediaOwners(draftSource);
  const self = mediaOwner(collection, id);
  const media = new Set<string>();
  // Every version on the draft counts: an upload replaced later in the draft is still its file.
  const versions: ContentSource[] = [liveSource];
  for (const { id: commit } of await ctx.backend.log('main', ctx.repo.branch, entry)) {
    versions.push(await ctx.backend.snapshotAt(commit));
  }
  for (const version of versions) {
    for (const path of mediaRefs((await version.readText(entry)) ?? '')) {
      if (!otherOwner(owners, path, self)) media.add(path);
    }
  }
  const live = await pathsIn(liveSource, [entry, ...media]);
  const draft = await pathsIn(draftSource, [entry, ...media]);
  const targets = [...new Set([...live, ...draft])].toSorted();

  const differing: string[] = [];
  for (const path of targets) {
    if (!sameBytes(await liveSource.readBytes(path), await draftSource.readBytes(path))) {
      differing.push(path);
    }
  }
  if (differing.length === 0) {
    return fail(
      `An ${label} "${id}" gibt es keine Änderung gegenüber der Live-Seite. Mit get_preview siehst du die offenen Änderungen.`,
    );
  }

  const renamed = !draft.has(entry) && live.has(entry);
  const extraFiles: ExtraFile[] = [];
  try {
    for (const path of differing.filter((file) => live.has(file))) {
      const content = await liveSource.readBytes(path);
      if (!content) throw new Error(`${path} ist auf der Live-Seite nicht lesbar`);
      extraFiles.push({ path, content });
    }
  } catch (error) {
    return saveFailed('discardEntry', error);
  }
  const result = await saveChanges(ctx, {
    writes: [],
    extraFiles,
    removeFiles: differing.filter((path) => !live.has(path)),
    message: `${label}: Änderung an ${id} zurückgenommen`,
    success:
      `Änderung an ${label} "${id}" zurückgenommen; der Eintrag entspricht wieder der Live-Seite. ` +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}`,
  });
  if (result.isError) {
    const renameInDraft = (await ctx.repo.changes()).some((subject) =>
      /: ID \S+ → \S+$/.test(subject),
    );
    if (!renameInDraft || !resultText(result).startsWith('Nicht gespeichert')) {
      return result;
    }
    return fail(
      `${resultText(result)}\nDiese Änderung hängt mit einer Umbenennung zusammen. Drehe die Umbenennung mit rename_content zurück oder verwirf den ganzen Entwurf mit discard_draft.`,
    );
  }
  if (!renamed) return result;
  return ok(
    `${resultText(result)}\nHinweis: Der Eintrag war umbenannt. Die Umbenennung wurde nicht automatisch zurückgenommen; unter der neuen ID gibt es ihn weiter. Bei Bedarf mit discard_entry auch die neue ID zurücknehmen oder rename_content nutzen.`,
  );
}
