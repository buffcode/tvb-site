import {
  collections,
  formatIssues,
  loadContent,
  type CollectionName,
  type Redirect,
} from '@tvb/schema';
import {
  BackendUnavailableError,
  RollbackFailedError,
  StaleBranchError,
  type FileWrite,
} from './backend.ts';
import {
  entryWrite,
  readRedirects,
  redirectsWrite,
  rootFileWrite,
  type RawEntry,
} from './content-files.ts';
import { draftSnapshot, type ToolContext } from './context.ts';
import { overlaySnapshot } from './overlay.ts';
import { describeError, log } from './log.ts';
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
  /** Answer when the content would be invalid afterwards, given the formatted issues. */
  invalid?: (issues: string) => string;
  /** Answer when the draft already holds exactly these changes. */
  unchanged?: string;
  /** Answer when the commit failed and nothing was changed. */
  failed?: string;
}

/**
 * Applies the changes to the draft in memory, validates the whole content and commits them in one
 * commit. When the draft moved meanwhile, it starts over once from the new head.
 *
 * `LocalGitBackend.commit` checks the parent and then writes, which is not atomic: a commit landing
 * in between would go unnoticed. That is safe only because the tool queue in `tools/index.ts` runs
 * one tool call at a time; keep every tool that saves on that queue. (`GitHubBackend.commit` moves
 * the ref by compare-and-swap, so there a concurrent commit always ends in `StaleBranchError`.) The queue belongs to one process,
 * so this assumes one MCP process per editor: two clients started with the same `TVB_EDITOR` share
 * the draft branch, and their saves are not serialized against each other.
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
        const issues = formatIssues(result.issues);
        return fail(
          request.invalid?.(issues) ?? `Nicht gespeichert. Bitte korrigieren:\n${issues}`,
        );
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
        if (head === base.commit) {
          return ok(request.unchanged ?? 'Keine Änderung: Der Inhalt war schon so gespeichert.');
        }
        return ok(request.success);
      } catch (error) {
        if (!(error instanceof StaleBranchError)) throw error;
        if (!(await movedAside(ctx, base.commit, [...written, ...deletes]))) break;
      }
    }
    return fail('Der Entwurf wurde gerade geändert, bitte noch einmal.');
  } catch (error) {
    return saveFailed('saveChanges', error, request.failed);
  }
}

/**
 * Logs why a save failed and answers the person: with `failed` (default: nothing changed), or with
 * the request to discard the draft when the commit could not be rolled back.
 */
export function saveFailed(
  where: string,
  error: unknown,
  failed = 'Speichern fehlgeschlagen. Es wurde nichts geändert.',
): ToolResult {
  log(`${where}: ${describeError(error)}`);
  if (error instanceof RollbackFailedError) {
    return fail(
      'Speichern fehlgeschlagen. Der Entwurf konnte nicht vollständig zurückgesetzt werden; bitte discard_draft aufrufen.',
    );
  }
  if (error instanceof BackendUnavailableError) return fail(error.message);
  return fail(failed);
}

/**
 * Whether the draft only moved on from `base` without touching `paths`, so the save may start over
 * on the new head. Not when the draft lost commits (discarded) or a new commit changed one of them.
 */
async function movedAside(ctx: ToolContext, base: string, paths: string[]): Promise<boolean> {
  const head = await ctx.backend.head(ctx.repo.branch);
  if (head === undefined) return false;
  if ((await ctx.backend.log(head, base)).length > 0) return false;
  const touched = new Set(paths);
  const changed = await ctx.backend.diff(base, head);
  return !changed.some(
    (file) => touched.has(file.path) || (file.oldPath !== undefined && touched.has(file.oldPath)),
  );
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
