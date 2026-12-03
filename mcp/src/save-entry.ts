import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  REDIRECTS_FILE,
  collections,
  formatIssues,
  loadContent,
  directorySource,
  type CollectionName,
  type Redirect,
} from '@tvb/schema';
import {
  entryPath,
  readRedirects,
  writeEntry,
  writeRootFile,
  writeRedirects,
  type RawEntry,
} from './content-files.ts';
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
  /** Changes `redirects.yaml` in the same commit. */
  updateRedirects?: (list: Redirect[]) => Redirect[];
}

export interface ChangeRequest {
  writes: { collection: CollectionName; id: string; entry: RawEntry }[];
  extraFiles?: { path: string; source: string }[];
  /** Files deleted from the draft in the same commit. */
  removeFiles?: string[];
  /** Changes `redirects.yaml` in the same commit (the file is only written if the list changed). */
  updateRedirects?: (list: Redirect[]) => Redirect[];
  /** YAML files in the content root (`navigation.yaml`, `home.yaml`) written in the same commit. */
  rootFiles?: { path: string; data: unknown }[];
  /** Commit message. */
  message: string;
  /** Shown to the person when the commit succeeded. */
  success: string;
}

/** Writes entries and removes files in the draft, validates the whole content and commits, or restores. */
export async function saveChanges(ctx: ToolContext, request: ChangeRequest): Promise<ToolResult> {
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
    for (const write of request.writes) {
      touched.push(entryPath(write.collection, write.id));
      await writeEntry(dir, write.collection, write.id, write.entry);
    }

    for (const file of request.rootFiles ?? []) {
      touched.push(file.path);
      await writeRootFile(dir, file.path, file.data);
    }

    if (request.updateRedirects) {
      const current = await readRedirects(directorySource(dir));
      const next = request.updateRedirects(current);
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        touched.push(REDIRECTS_FILE);
        await writeRedirects(dir, next);
      }
    }

    const result = await loadContent(dir);
    if (!result.ok) {
      await ctx.repo.restore(touched);
      return fail(`Nicht gespeichert. Bitte korrigieren:\n${formatIssues(result.issues)}`);
    }
    const head = await ctx.repo.commit(touched, request.message);
    if (!head) return ok('Keine Änderung: Der Inhalt war schon so gespeichert.');
    return ok(request.success);
  } catch (error) {
    process.stderr.write(`saveChanges: ${String(error)}\n`);
    try {
      await ctx.repo.restore(touched);
    } catch (restoreError) {
      process.stderr.write(`saveChanges restore: ${String(restoreError)}\n`);
      return fail(
        'Speichern fehlgeschlagen. Der Entwurf konnte nicht vollständig zurückgesetzt werden; bitte discard_draft aufrufen.',
      );
    }
    return fail('Speichern fehlgeschlagen. Es wurde nichts geändert.');
  }
}

/** Writes one entry into the draft, validates the whole content and commits, or restores. */
export function saveEntry(ctx: ToolContext, request: SaveRequest): Promise<ToolResult> {
  return saveChanges(ctx, {
    writes: [{ collection: request.collection, id: request.id, entry: request.entry }],
    extraFiles: request.extraFiles,
    removeFiles: request.removeFiles,
    updateRedirects: request.updateRedirects,
    message: `${collections[request.collection].label}: ${request.label} (${request.id})`,
    success:
      `Im Entwurf gespeichert (${request.id}). Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
  });
}
