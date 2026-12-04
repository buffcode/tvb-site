import { collections, ID_PATTERN, type CollectionName } from '@tvb/schema';
import { z } from 'zod';
import { parseEntry } from '../changes.ts';
import { entryPath } from '../content-files.ts';
import { BackendUnavailableError, type ChangedFile } from '../backend.ts';
import { draftSnapshot, type ToolContext } from '../context.ts';
import { describeError, log } from '../log.ts';
import { revertChanges } from '../revert.ts';
import { saveChanges, type ExtraFile } from '../save-entry.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { collectionSchema } from './read.ts';

const STATE = { A: 'neu', M: 'geändert', D: 'entfernt', R: 'umbenannt' } as const;
const MAX_FILES_SHOWN = 6;

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** An ISO commit date as `TT.MM.JJJJ HH:MM` in Berlin time. */
function germanDate(iso: string): string {
  const parts = Object.fromEntries(
    DATE_FORMAT.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
}

export const getHistoryShape = {
  collection: collectionSchema
    .optional()
    .describe('Nur Änderungen an dieser Inhaltsart (z. B. teams, news)'),
  id: z
    .string()
    .optional()
    .describe(
      'Nur Änderungen an diesem Eintrag (braucht collection); Umbenennungen werden verfolgt',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Wie viele Änderungen höchstens gezeigt werden (Standard 20)'),
};
export const revertChangeShape = {
  commit: z.string().describe('Kennung der Änderung aus get_history (hexadezimal, z. B. 3fa9c1b)'),
};

export interface GetHistoryInput {
  collection?: CollectionName;
  id?: string;
  limit?: number;
}
export interface RevertChangeInput {
  commit: string;
}

function describeFile(file: ChangedFile): string {
  const state = STATE[file.status];
  const entry = parseEntry(file.path);
  if (entry) {
    const label = collections[entry.collection].label;
    const old = file.oldPath ? parseEntry(file.oldPath) : undefined;
    return `${label} ${old ? `${old.id} → ${entry.id}` : entry.id} (${state})`;
  }
  if (file.path === 'redirects.yaml') return `Weiterleitungen (${state})`;
  if (file.path === 'navigation.yaml') return `Menü (${state})`;
  if (file.path === 'home.yaml') return `Startseite (${state})`;
  return `Datei ${file.path} (${state})`;
}

/** Reads the history of the live site; read-only. */
export async function getHistory(ctx: ToolContext, input: GetHistoryInput): Promise<ToolResult> {
  const { collection, id } = input;
  if (id !== undefined && !collection) {
    return fail('Für einen einzelnen Eintrag braucht get_history auch die Angabe collection.');
  }
  if (id !== undefined && !ID_PATTERN.test(id)) return fail('Ungültige ID.');
  const path = collection ? (id ? entryPath(collection, id) : `${collection}/`) : undefined;
  const commits = await ctx.backend.history('main', {
    limit: input.limit ?? 20,
    path,
    follow: id !== undefined,
  });
  if (commits.length === 0) return ok('Keine Änderungen auf der Live-Seite gefunden.');
  const lines = commits.map((commit) => {
    const shown = commit.files.slice(0, MAX_FILES_SHOWN).map(describeFile);
    const more = commit.files.length - shown.length;
    const files = [...shown, ...(more > 0 ? [`und ${more} weitere`] : [])].join(', ');
    return (
      `- ${commit.short} · ${germanDate(commit.date)} · ${commit.author} · ${commit.subject}` +
      (files ? `\n  Geändert: ${files}` : '')
    );
  });
  return ok(
    `Änderungen auf der Live-Seite, neueste zuerst:\n${lines.join('\n')}\n` +
      'Eine Änderung zurücknehmen: revert_change mit der Kennung am Zeilenanfang.',
  );
}

const REVERT_FAILED = 'Zurücknehmen fehlgeschlagen. Es wurde nichts geändert.';

/** Reverts a live commit inside the draft (never on live); validates the result before committing. */
export async function revertChange(
  ctx: ToolContext,
  input: RevertChangeInput,
): Promise<ToolResult> {
  const live = await ctx.backend.findCommit('main', input.commit.trim());
  if (!live) {
    return fail(
      'Diese Änderung gibt es auf der Live-Seite nicht. Mit get_history siehst du die Kennungen (nur Hexadezimalzeichen, mindestens 4).',
    );
  }
  const label = `${live.short} (${live.subject})`;
  let revert: Awaited<ReturnType<typeof revertChanges>>;
  try {
    revert = await revertChanges(ctx.backend, await draftSnapshot(ctx), live.id);
  } catch (error) {
    log(`revertChange: ${describeError(error)}`);
    if (error instanceof BackendUnavailableError) return fail(error.message);
    return fail(REVERT_FAILED);
  }
  if (!revert.ok) {
    return fail(
      `Die Änderung ${label} lässt sich nicht automatisch zurücknehmen: Konflikt mit späteren Änderungen. Der Entwurf ist unverändert. Ändere die Inhalte stattdessen von Hand mit den save_*-Werkzeugen.`,
    );
  }
  const extraFiles: ExtraFile[] = revert.writes.map(({ path, content }) => ({
    path,
    content: typeof content === 'string' ? new TextEncoder().encode(content) : content,
  }));
  // saveChanges validates, commits on the draft head the revert was computed on and retries only
  // when the draft moved without touching these files.
  return saveChanges(ctx, {
    writes: [],
    extraFiles,
    removeFiles: revert.deletes,
    message: `Änderung zurückgenommen: ${live.subject} (${live.short})`,
    success:
      `Änderung ${label} im Entwurf zurückgenommen. Die Live-Seite bleibt unverändert, bis veröffentlicht wird. ` +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
    invalid: (issues) =>
      `Die Änderung ${label} lässt sich nicht zurücknehmen, weil der Inhalt danach ungültig wäre. Der Entwurf ist unverändert.\n${issues}`,
    unchanged: `Keine Änderung: ${label} ist im Entwurf schon zurückgenommen.`,
    failed: REVERT_FAILED,
  });
}
