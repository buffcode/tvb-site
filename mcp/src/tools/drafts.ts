import type { ToolContext } from '../context.ts';
import { ok, type ToolResult } from '../result.ts';

export async function listDrafts(ctx: ToolContext): Promise<ToolResult> {
  const drafts = await ctx.repo.listDrafts();
  if (drafts.length === 0) return ok('Keine Entwürfe vorhanden.');
  return ok(
    drafts
      .map(
        ({ branch, ahead }) =>
          `- ${branch}: ${ahead} Änderung(en)${branch === ctx.repo.branch ? ' (dein Entwurf)' : ''}`,
      )
      .join('\n'),
  );
}
