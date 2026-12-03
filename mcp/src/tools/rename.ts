import {
  COLLECTION_NAMES,
  HOME_FILE,
  ID_PATTERN,
  NAVIGATION_FILE,
  REQUIRED_PAGE_IDS,
  collections,
  type CollectionName,
} from '@tvb/schema';
import { z } from 'zod';
import { entryPath, listIds, readEntry, readRootFile, type RawEntry } from '../content-files.ts';
import type { ToolContext } from '../context.ts';
import { planMediaRename } from '../media.ts';
import { renameRedirects } from '../redirects.ts';
import {
  rewriteLinks,
  rewriteLinksDeep,
  rewriteNewsFilters,
  rewriteReferences,
  rewriteTargetsDeep,
} from '../references.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { saveChanges, saveFailed, type ExtraFile } from '../save-entry.ts';
import { slugify } from '../slug.ts';
import { collectionSchema } from './read.ts';

export const renameContentShape = {
  collection: collectionSchema,
  id: z.string().describe('Bisherige ID des Eintrags (siehe list_content)'),
  newId: z
    .string()
    .optional()
    .describe(
      'Neue ID (Kleinbuchstaben, Ziffern, Bindestriche). Ohne Angabe wird sie aus dem Namen bzw. Titel des Eintrags gebildet.',
    ),
};

export interface RenameContentInput {
  collection: CollectionName;
  id: string;
  newId?: string;
}

function defaultId(collection: CollectionName, entry: RawEntry): string {
  if (collection === 'news') {
    const date = typeof entry.data.date === 'string' ? entry.data.date : '';
    const title = typeof entry.data.title === 'string' ? entry.data.title : '';
    return date && title ? `${date}-${slugify(title, 50)}` : '';
  }
  const name = entry.data.name ?? entry.data.title;
  return typeof name === 'string' ? slugify(name) : '';
}

function mapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]),
    );
  }
  return value;
}

/** Changes an entry's id (file name, address, own media files) and every reference to it in one commit. */
export async function renameContent(
  ctx: ToolContext,
  input: RenameContentInput,
): Promise<ToolResult> {
  const { collection, id } = input;
  const { label } = collections[collection];
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  if (input.newId !== undefined && !ID_PATTERN.test(input.newId)) return fail('Ungültige ID.');
  if (collection === 'pages' && REQUIRED_PAGE_IDS.includes(id)) {
    return fail(`Die Seite "${id}" ist eine Pflichtseite, die ID muss bleiben.`);
  }
  const source =
    (await ctx.backend.snapshot(ctx.repo.branch)) ?? (await ctx.backend.snapshot('main'));
  if (!source) return saveFailed('renameContent', new Error('Kein Inhalt zum Lesen'));
  const existing = await readEntry(source, collection, id);
  if (!existing) return fail(`${label} "${id}" gibt es nicht.`);
  if (existing.data.archived === true) {
    return fail(
      `${label} "${id}" ist archiviert und lässt sich so nicht umbenennen. Bitte zuerst mit archive_content (archived false) zurückholen, dann umbenennen und bei Bedarf wieder archivieren.`,
    );
  }
  const newId = input.newId ?? defaultId(collection, existing);
  if (!newId) return fail('Aus dem Namen lässt sich keine ID bilden. Bitte newId angeben.');
  if (newId === id) return ok('Die Adresse passt bereits zum Namen.');
  if (await readEntry(source, collection, newId)) {
    return fail(`Die ID "${newId}" ist schon vergeben.`);
  }

  const media = await planMediaRename(source, collection, id, newId);
  if (!media.ok) return fail(media.message);
  const renameFiles = (value: string): string =>
    media.moves.reduce((text, move) => text.replaceAll(move.from, move.to), value);

  const writes: { collection: CollectionName; id: string; entry: RawEntry }[] = [];
  for (const holder of COLLECTION_NAMES) {
    for (const holderId of await listIds(source, holder)) {
      const isSelf = holder === collection && holderId === id;
      const entry = isSelf ? existing : await readEntry(source, holder, holderId);
      if (!entry) continue;
      const data = rewriteLinksDeep(
        rewriteReferences(entry.data, collection, holder, id, newId),
        collection,
        id,
        newId,
      ) as Record<string, unknown>;
      const body = rewriteLinks(entry.body, collection, id, newId);
      const changed = JSON.stringify(data) !== JSON.stringify(entry.data) || body !== entry.body;
      if (isSelf)
        writes.push({
          collection,
          id: newId,
          entry: {
            data: mapStrings(data, renameFiles) as Record<string, unknown>,
            body: renameFiles(body),
          },
        });
      else if (changed)
        writes.push({
          collection: holder,
          id: holderId,
          entry: { data, body },
        });
    }
  }

  // Menu and home page hold targets such as `page:<id>` and links in their texts.
  const rootFiles: { path: string; data: unknown }[] = [];
  for (const path of [NAVIGATION_FILE, HOME_FILE]) {
    const data = await readRootFile(source, path);
    if (data === undefined) continue;
    const rewritten = rewriteTargetsDeep(
      rewriteLinksDeep(
        path === HOME_FILE ? rewriteNewsFilters(data, collection, id, newId) : data,
        collection,
        id,
        newId,
      ),
      collection,
      id,
      newId,
    );
    if (JSON.stringify(rewritten) !== JSON.stringify(data))
      rootFiles.push({ path, data: rewritten });
  }

  const extraFiles: ExtraFile[] = [];
  try {
    for (const move of media.moves) {
      const content = await source.readBytes(move.from);
      if (!content) throw new Error(`${move.from} ist nicht lesbar`);
      extraFiles.push({ path: move.to, content });
    }
  } catch (error) {
    return saveFailed('renameContent', error);
  }
  const redirects = renameRedirects(collection, id, newId);
  return saveChanges(ctx, {
    writes,
    rootFiles,
    extraFiles,
    removeFiles: [entryPath(collection, id), ...media.moves.map((move) => move.from)],
    updateRedirects: redirects,
    message: `${label}: ID ${id} → ${newId}`,
    success:
      `ID geändert: ${id} → ${newId}. Alle Verweise sind angepasst. ` +
      (redirects
        ? 'Die alte Adresse leitet jetzt auf die neue weiter. '
        : `${label}-Einträge haben keine eigene Seite; es gibt daher keine Weiterleitung. `) +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
  });
}
