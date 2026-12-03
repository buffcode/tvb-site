import { directorySource, type ContentSource } from '@tvb/schema';
import type { Author, ContentBackend, Snapshot } from './backend.ts';
import type { Config } from './config.ts';
import type { ContentRepo } from './content-repo.ts';

export interface ToolContext {
  config: Config;
  repo: ContentRepo;
  backend: ContentBackend;
  author: Author;
}

/** Where reads happen: the editor's draft if it exists, else live. */
export async function readSource(ctx: ToolContext): Promise<ContentSource> {
  return directorySource((await ctx.repo.hasDraft()) ? ctx.repo.draftDir : ctx.repo.contentDir);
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
