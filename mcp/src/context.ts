import { directorySource, type ContentSource } from '@tvb/schema';
import type { Config } from './config.ts';
import type { ContentRepo } from './content-repo.ts';

export interface ToolContext {
  config: Config;
  repo: ContentRepo;
}

/** Where reads happen: the editor's draft if it exists, else live. */
export async function readSource(ctx: ToolContext): Promise<ContentSource> {
  return directorySource((await ctx.repo.hasDraft()) ? ctx.repo.draftDir : ctx.repo.contentDir);
}
