import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { collections, formatIssues, loadContent, type CollectionName } from '@tvb/schema';
import { entryPath, writeEntry, type RawEntry } from './content-files.ts';
import type { ToolContext } from './context.ts';
import { fail, ok, type ToolResult } from './result.ts';

export interface SaveRequest {
  collection: CollectionName;
  id: string;
  entry: RawEntry;
  /** Files copied into the draft before validation, e.g. an uploaded image. */
  extraFiles?: { path: string; source: string }[];
  /** Files deleted from the draft in the same commit, e.g. an older photo of the same post. */
  removeFiles?: string[];
  /** Human-readable name for the commit message, usually the title. */
  label: string;
}

/** Writes the entry into the draft, validates the whole content and commits, or restores. */
export async function saveEntry(ctx: ToolContext, request: SaveRequest): Promise<ToolResult> {
  const touched: string[] = [];
  try {
    const dir = await ctx.repo.ensureDraft();
    for (const file of request.extraFiles ?? []) {
      touched.push(file.path);
      await mkdir(dirname(join(dir, file.path)), { recursive: true });
      await copyFile(file.source, join(dir, file.path));
    }
    for (const path of request.removeFiles ?? []) {
      touched.push(path);
      await rm(join(dir, path), { force: true });
    }
    touched.push(entryPath(request.collection, request.id));
    await writeEntry(dir, request.collection, request.id, request.entry);

    const result = await loadContent(dir);
    if (!result.ok) {
      await ctx.repo.restore(touched);
      return fail(`Nicht gespeichert. Bitte korrigieren:\n${formatIssues(result.issues)}`);
    }
    const label = collections[request.collection].label;
    const head = await ctx.repo.commit(touched, `${label}: ${request.label} (${request.id})`);
    if (!head) return ok('Keine Änderung: Der Inhalt war schon so gespeichert.');
    return ok(
      `Im Entwurf gespeichert (${request.id}). Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
        'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
    );
  } catch (error) {
    process.stderr.write(`saveEntry: ${String(error)}\n`);
    try {
      await ctx.repo.restore(touched);
    } catch (restoreError) {
      process.stderr.write(`saveEntry restore: ${String(restoreError)}\n`);
      return fail(
        'Speichern fehlgeschlagen. Der Entwurf konnte nicht vollständig zurückgesetzt werden; bitte discard_draft aufrufen.',
      );
    }
    return fail('Speichern fehlgeschlagen. Es wurde nichts geändert.');
  }
}
