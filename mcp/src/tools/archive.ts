import {
  HOME_FILE,
  NAVIGATION_FILE,
  collections,
  ID_PATTERN,
  type CollectionName,
  directorySource,
  type ContentSource,
} from '@tvb/schema';
import { z } from 'zod';
import { entryPath, listIds, readEntry, readRootFile } from '../content-files.ts';
import { berlinToday, germanDate } from '../dates.ts';
import { git } from '../git.ts';
import { targetUsages } from '../references.ts';
import type { ToolContext } from '../context.ts';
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
  const source = directorySource(dir);
  const path = entryPath(collection, id);
  const out = await git(dir, ['log', '--follow', '--name-only', '--format=', '--', path]);
  const ids: string[] = [];
  for (const line of out.split('\n')) {
    const match = /^([a-z-]+)\/([a-z0-9-]+)\.(?:yaml|md)$/.exec(line.trim());
    const former = match?.[2];
    if (match?.[1] !== collection || !former || former === id || ids.includes(former)) continue;
    if (await readEntry(source, collection, former)) continue;
    ids.push(former);
  }
  return ids;
}

/**
 * Sections of the stored home page that show `series` when event `id` is the last active
 * event of that series, as „Abschnitt N (type)“; empty when archiving it leaves the page valid.
 */
async function lastOfSeriesUsages(
  source: ContentSource,
  id: string,
  series: unknown,
): Promise<string[]> {
  if (typeof series !== 'string') return [];
  const home = (await readRootFile(source, HOME_FILE)) as { sections?: unknown } | undefined;
  const sections = Array.isArray(home?.sections)
    ? (home.sections as Record<string, unknown>[])
    : [];
  const usages = sections.flatMap((section, index) =>
    (section.type === 'series' || section.type === 'events') && section.series === series
      ? [`Abschnitt ${index + 1} (${String(section.type)})`]
      : [],
  );
  if (usages.length === 0) return [];
  for (const other of await listIds(source, 'events')) {
    if (other === id) continue;
    const entry = await readEntry(source, 'events', other);
    if (entry?.data.series === series && entry.data.archived !== true) return [];
  }
  return usages;
}

/** Collections a notice may point to (its `scope` lists). */
const NOTICE_SCOPES: readonly CollectionName[] = ['teams', 'departments', 'venues'];

interface NoticeUsage {
  text: string;
  expired: boolean;
}

/**
 * Notices that are not archived and whose scope lists entry `id` of `collection`, as
 * „Hinweis „title“ (id)“; a notice past its `to` (Berlin date, as the site decides) is marked.
 */
async function noticeUsages(
  source: ContentSource,
  collection: CollectionName,
  id: string,
): Promise<NoticeUsage[]> {
  if (!NOTICE_SCOPES.includes(collection)) return [];
  const today = berlinToday();
  const usages: NoticeUsage[] = [];
  for (const noticeId of await listIds(source, 'notices')) {
    const notice = await readEntry(source, 'notices', noticeId);
    if (!notice || notice.data.archived === true) continue;
    const scope = notice.data.scope as Record<string, unknown> | undefined;
    const ids = scope?.[collection];
    if (!Array.isArray(ids) || !ids.includes(id)) continue;
    const to = notice.data.to;
    const expired = typeof to === 'string' && to < today;
    usages.push({
      text: `Hinweis „${String(notice.data.title)}“ (${noticeId})${expired ? `, abgelaufen am ${germanDate(to)}` : ''}`,
      expired,
    });
  }
  return usages;
}

/** Hides an entry from the site (or restores it) without deleting anything. */
export async function archiveContent(
  ctx: ToolContext,
  input: ArchiveContentInput,
): Promise<ToolResult> {
  const { collection, id } = input;
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  const dir = (await ctx.repo.hasDraft()) ? ctx.repo.draftDir : ctx.repo.contentDir;
  const source = directorySource(dir);
  const existing = await readEntry(source, collection, id);
  if (!existing) return fail(`${collections[collection].label} "${id}" gibt es nicht.`);
  if (input.archived !== false) {
    const usages = targetUsages(
      await readRootFile(source, NAVIGATION_FILE),
      await readRootFile(source, HOME_FILE),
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
  if (archived) {
    const notices = await noticeUsages(source, collection, id);
    if (notices.length > 0) {
      return fail(
        `${collections[collection].label} "${id}" kann noch nicht archiviert werden, diese nicht archivierten Hinweise zeigen noch darauf:\n` +
          notices.map((usage) => `- ${usage.text}`).join('\n') +
          (notices.some((usage) => usage.expired)
            ? '\nAbgelaufene Hinweise zeigt die Website nicht mehr; archiviere sie zuerst (archive_content mit collection notices).'
            : '') +
          '\nNimm den Eintrag zuerst aus dem Bereich (scope) des Hinweises (save_notice) oder archiviere den Hinweis (archive_content mit collection notices), dann archiviere den Eintrag.',
      );
    }
  }
  if (archived && collection === 'events') {
    const series = existing.data.series;
    const usages = await lastOfSeriesUsages(source, id, series);
    if (usages.length > 0) {
      return fail(
        `Termin "${id}" ist der letzte aktive Termin der Reihe „${String(series)}“, die die Startseite noch zeigt: ${usages.join(', ')}.\n` +
          'Ändere zuerst die Startseite (save_home) oder lege einen weiteren Termin der Reihe an (save_event), dann archiviere den Termin.',
      );
    }
  }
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
