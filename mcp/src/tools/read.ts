import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { COLLECTION_NAMES, collections, ID_PATTERN, type CollectionName } from '@tvb/schema';
import { z } from 'zod';
import { entryPath, listIds, readEntry } from '../content-files.ts';
import { readDir, type ToolContext } from '../context.ts';
import { fail, ok, type ToolResult } from '../result.ts';

export const collectionSchema = z
  .enum(COLLECTION_NAMES as [CollectionName, ...CollectionName[]])
  .describe('Inhaltsart, z. B. news, events, teams, venues, people, roles, pages');

const EVENT_STATUS_NOTES: Record<string, string> = {
  cancelled: ' (abgesagt)',
  postponed: ' (verschoben)',
};

export const listContentShape = { collection: collectionSchema };
export const getContentShape = { collection: collectionSchema, id: z.string() };

export async function listContent(
  ctx: ToolContext,
  input: { collection: CollectionName },
): Promise<ToolResult> {
  const dir = await readDir(ctx);
  const ids = await listIds(dir, input.collection);
  if (ids.length === 0) return ok(`Keine Einträge vom Typ ${collections[input.collection].label}.`);
  const lines = await Promise.all(
    ids.map(async (id) => {
      const entry = await readEntry(dir, input.collection, id);
      const label = entry?.data.title ?? entry?.data.name;
      const archived = entry?.data.archived === true ? ' (archiviert)' : '';
      const status =
        input.collection === 'events' ? EVENT_STATUS_NOTES[String(entry?.data.status)] : undefined;
      const notes = `${status ?? ''}${archived}`;
      return typeof label === 'string' ? `- ${id}: ${label}${notes}` : `- ${id}${notes}`;
    }),
  );
  return ok(lines.join('\n'));
}

export async function getContent(
  ctx: ToolContext,
  input: { collection: CollectionName; id: string },
): Promise<ToolResult> {
  const missing = `${collections[input.collection].label} "${input.id}" gibt es nicht.`;
  if (!ID_PATTERN.test(input.id)) return fail(missing);
  try {
    return ok(
      await readFile(join(await readDir(ctx), entryPath(input.collection, input.id)), 'utf8'),
    );
  } catch {
    return fail(missing);
  }
}
