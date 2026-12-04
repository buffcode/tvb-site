import type { Author, ContentBackend, Snapshot } from './backend.ts';
import type { ToolConfig } from './tool-config.ts';
import type { ContentRepo } from './content-repo.ts';
import type { UploadStore } from './upload-store.ts';

export interface ToolContext {
  config: ToolConfig;
  repo: ContentRepo;
  backend: ContentBackend;
  author: Author;
  uploads: UploadStore;
}

/**
 * Where reads happen: the editor's draft if its branch exists (`hasDraft`), else live. Reading
 * never creates a draft; a backend that lost the draft's working state gets it back first.
 */
export async function readSource(ctx: ToolContext): Promise<Snapshot> {
  if (await ctx.repo.hasDraft()) return draftSnapshot(ctx);
  const live = await ctx.backend.snapshot('main');
  if (!live) throw new Error('Die Live-Seite ist nicht lesbar');
  return live;
}

/** The editor's draft at its head; created from live first when it does not exist yet. */
export async function draftSnapshot(ctx: ToolContext): Promise<Snapshot> {
  const branch = ctx.repo.branch;
  const existing = await ctx.backend.snapshot(branch);
  if (existing) return existing;
  await ctx.backend.createBranch(branch, 'main');
  const created = await ctx.backend.snapshot(branch);
  if (!created) throw new Error(`Der Entwurf ${branch} ließ sich nicht anlegen`);
  return created;
}
