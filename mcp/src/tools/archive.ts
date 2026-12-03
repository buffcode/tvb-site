import {
  HOME_FILE,
  NAVIGATION_FILE,
  collections,
  ID_PATTERN,
  type CollectionName,
} from '@tvb/schema';
import { z } from 'zod';
import { entryPath, readEntry, readRootFile } from '../content-files.ts';
import { git } from '../git.ts';
import { targetUsages } from '../references.ts';
import { readDir, type ToolContext } from '../context.ts';
import { fail, type ToolResult } from '../result.ts';
import { archiveRedirects } from '../redirects.ts';
import { saveMerged } from '../save-merged.ts';
import { collectionSchema } from './read.ts';

export const archiveContentShape = {
  collection: collectionSchema,
  id: z.string().describe('ID des Eintrags (siehe list_content)'),
  archived: z
    .boolean()
    .optional()
    .describe('true (Standard) blendet den Eintrag aus, false holt ihn zurück'),
};

export interface ArchiveContentInput {
  collection: CollectionName;
  id: string;
  archived?: boolean;
}

/**
 * Ids the entry had before earlier renames, from the history of its file (newest first); ids that
 * belong to an existing entry again are left out.
 */
async function formerIds(dir: string, collection: CollectionName, id: string): Promise<string[]> {
  const path = entryPath(collection, id);
  const out = await git(dir, ['log', '--follow', '--name-only', '--format=', '--', path]);
  const ids: string[] = [];
  for (const line of out.split('\n')) {
    const match = /^([a-z-]+)\/([a-z0-9-]+)\.(?:yaml|md)$/.exec(line.trim());
    const former = match?.[2];
    if (match?.[1] !== collection || !former || former === id || ids.includes(former)) continue;
    if (await readEntry(dir, collection, former)) continue;
    ids.push(former);
  }
  return ids;
}

/** Hides an entry from the site (or restores it) without deleting anything. */
export async function archiveContent(
  ctx: ToolContext,
  input: ArchiveContentInput,
): Promise<ToolResult> {
  const { collection, id } = input;
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  const dir = await readDir(ctx);
  const existing = await readEntry(dir, collection, id);
  if (!existing) return fail(`${collections[collection].label} "${id}" gibt es nicht.`);
  if (input.archived !== false) {
    const usages = targetUsages(
      await readRootFile(dir, NAVIGATION_FILE),
      await readRootFile(dir, HOME_FILE),
      collection,
      id,
    );
    if (usages.length > 0) {
      return fail(
        `${collections[collection].label} "${id}" kann noch nicht archiviert werden, sie wird noch verwendet:\n` +
          usages.map((usage) => `- ${usage}`).join('\n') +
          '\nÄndere zuerst das Menü (save_navigation) und die Startseite (save_home), dann archiviere den Eintrag.',
      );
    }
  }
  const archived = input.archived ?? true;
  return saveMerged(ctx, {
    collection,
    id,
    fields: { archived },
    nameField: typeof existing.data.title === 'string' ? 'title' : 'name',
    updateRedirects: archiveRedirects(
      collection,
      id,
      archived,
      archived ? [] : await formerIds(dir, collection, id),
    ),
  });
}
