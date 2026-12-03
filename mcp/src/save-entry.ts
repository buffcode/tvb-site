import {
  collections,
  formatIssues,
  loadContent,
  type CollectionName,
  type Redirect,
} from '@tvb/schema';
import { StaleBranchError, type FileWrite } from './backend.ts';
import {
  entryWrite,
  readRedirects,
  redirectsWrite,
  rootFileWrite,
  type RawEntry,
} from './content-files.ts';
import { draftSnapshot, type ToolContext } from './context.ts';
import { overlaySnapshot } from './overlay.ts';
import { fail, ok, type ToolResult } from './result.ts';

/** A file committed as it is, e.g. an uploaded image. */
export interface ExtraFile {
  path: string;
  content: Uint8Array;
}

export interface SaveRequest {
  collection: CollectionName;
  id: string;
  entry: RawEntry;
  /** Files committed with the entry, e.g. an uploaded image. */
  extraFiles?: ExtraFile[];
  /** Files deleted from the draft in the same commit, e.g. an older photo of the same post. */
  removeFiles?: string[];
  /** Human-readable name for the commit message, usually the title. */
  label: string;
  /** Changes `redirects.yaml` in the same commit. */
  updateRedirects?: (list: Redirect[]) => Redirect[];
}

export interface ChangeRequest {
  writes: { collection: CollectionName; id: string; entry: RawEntry }[];
  extraFiles?: ExtraFile[];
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

/**
 * Applies the changes to the draft in memory, validates the whole content and commits them in one
 * commit. When the draft moved meanwhile, it starts over once from the new head.
 */
export async function saveChanges(ctx: ToolContext, request: ChangeRequest): Promise<ToolResult> {
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const base = await draftSnapshot(ctx);
      const current = await readRedirects(base);
      const next = request.updateRedirects?.(current);
      const writes: FileWrite[] = [
        ...(request.extraFiles ?? []).map((file) => ({ path: file.path, content: file.content })),
        ...request.writes.map((write) => entryWrite(write.collection, write.id, write.entry)),
        ...(request.rootFiles ?? []).map((file) => rootFileWrite(file.path, file.data)),
        ...(next && JSON.stringify(next) !== JSON.stringify(current) ? [redirectsWrite(next)] : []),
      ];
      // The commit writes before it deletes; a path written here is kept, as validated.
      const written = new Set(writes.map((write) => write.path));
      const deletes = (request.removeFiles ?? []).filter((path) => !written.has(path));
      const result = await loadContent(overlaySnapshot(base, writes, deletes));
      if (!result.ok) {
        return fail(`Nicht gespeichert. Bitte korrigieren:\n${formatIssues(result.issues)}`);
      }
      try {
        const head = await ctx.backend.commit({
          branch: ctx.repo.branch,
          expectedParent: base.commit,
          author: ctx.author,
          message: request.message,
          writes,
          deletes,
        });
        if (head === base.commit) return ok('Keine Änderung: Der Inhalt war schon so gespeichert.');
        return ok(request.success);
      } catch (error) {
        if (!(error instanceof StaleBranchError)) throw error;
      }
    }
    return fail('Der Entwurf wurde gerade geändert, bitte noch einmal.');
  } catch (error) {
    process.stderr.write(`saveChanges: ${String(error)}\n`);
    return fail('Speichern fehlgeschlagen. Es wurde nichts geändert.');
  }
}

/** Saves one entry into the draft, validated with the whole content, in one commit. */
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
