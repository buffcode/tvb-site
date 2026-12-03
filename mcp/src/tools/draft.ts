import { describeChanges } from '../changes.ts';
import { PublishError } from '../content-repo.ts';
import type { ToolContext } from '../context.ts';
import { pagesWithPlaceholders } from '../legal.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { readStatus } from '../status.ts';

const NO_DRAFT =
  'Es gibt noch keinen Entwurf. Änderungen entstehen mit save_news, save_event oder save_team.';

async function buildState(ctx: ToolContext, head: string) {
  const status = await readStatus(ctx.config.pocDir, ctx.repo.branch);
  if (!status || status.commit !== head || status.state === 'building')
    return { state: 'building' as const };
  return status.state === 'ok'
    ? { state: 'ok' as const }
    : { state: 'failed' as const, log: status.log ?? '' };
}

export async function getPreview(ctx: ToolContext): Promise<ToolResult> {
  if (!(await ctx.repo.hasDraft())) return ok(NO_DRAFT);
  const changes = await describeChanges(ctx);
  const list = changes.length
    ? `Offene Änderungen gegenüber Live:\n${changes.join('\n')}`
    : 'Keine offenen Änderungen gegenüber Live.';
  const build = await buildState(ctx, await ctx.repo.head());
  const state =
    build.state === 'ok'
      ? `Vorschau ist aktuell: ${ctx.config.previewUrl}`
      : build.state === 'building'
        ? `Die Vorschau wird gebaut (meist unter 30 Sekunden): ${ctx.config.previewUrl}`
        : `Der Vorschau-Build ist fehlgeschlagen. Die alte Vorschau bleibt sichtbar.\n${build.log}`;
  return ok(`${state}\n\n${list}`);
}

export async function publishDraft(ctx: ToolContext): Promise<ToolResult> {
  if (!(await ctx.repo.hasDraft())) return fail('Keine offenen Änderungen zum Veröffentlichen.');
  const changes = await ctx.repo.changes();
  if (changes.length === 0) return fail('Keine offenen Änderungen zum Veröffentlichen.');
  const head = await ctx.repo.head();
  const placeholders = await pagesWithPlaceholders(ctx.repo.draftDir, head);
  if (placeholders.length > 0) {
    return fail(
      `Diese Pflichtseiten enthalten noch Musterangaben aus der Vorlage: ${placeholders.join(', ')}. So kann nicht veröffentlicht werden. Ersetze den Text mit save_page (id ${placeholders.join(' bzw. ')}) durch die echten Angaben und veröffentliche dann erneut.`,
    );
  }
  const build = await buildState(ctx, head);
  if (build.state === 'building') {
    return fail(
      'Die Vorschau für den neuesten Stand ist noch nicht fertig. Bitte kurz warten und get_preview aufrufen.',
    );
  }
  if (build.state === 'failed')
    return fail('Der Vorschau-Build ist fehlgeschlagen. So kann nicht veröffentlicht werden.');
  try {
    await ctx.repo.publish(head);
  } catch (error) {
    if (error instanceof PublishError) return fail(error.message);
    throw error;
  }
  return ok(
    `Veröffentlicht: ${changes.length} Änderung(en). Die Live-Seite wird jetzt neu gebaut: ${ctx.config.liveUrl}`,
  );
}

export async function discardDraft(ctx: ToolContext): Promise<ToolResult> {
  if (!(await ctx.repo.hasDraft())) return ok('Es gibt keinen Entwurf.');
  await ctx.repo.discard();
  return ok('Entwurf verworfen. Er entspricht wieder der Live-Seite.');
}
