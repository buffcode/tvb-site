import { collections, ID_PATTERN, type CollectionName } from '@tvb/schema';
import { z } from 'zod';
import { readEntry } from '../content-files.ts';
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

/** Hides an entry from the site (or restores it) without deleting anything. */
export async function archiveContent(
  ctx: ToolContext,
  input: ArchiveContentInput,
): Promise<ToolResult> {
  const { collection, id } = input;
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  const existing = await readEntry(await readDir(ctx), collection, id);
  if (!existing) return fail(`${collections[collection].label} "${id}" gibt es nicht.`);
  return saveMerged(ctx, {
    collection,
    id,
    fields: { archived: input.archived ?? true },
    nameField: typeof existing.data.title === 'string' ? 'title' : 'name',
    updateRedirects: archiveRedirects(collection, id, input.archived ?? true),
  });
}
