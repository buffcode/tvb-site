import { isScheduled } from '@tvb/schema';
import { describeChanges } from '../changes.ts';
import { listIds, readEntry } from '../content-files.ts';
import { PublishError } from '../content-repo.ts';
import { readDir, type ToolContext } from '../context.ts';
import { berlinToday, germanDate } from '../dates.ts';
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

/**
 * Posts of `dir` that the live site does not show yet (publishAt after today in Berlin), earliest
 * first, as a paragraph; empty without any.
 */
async function scheduledPosts(dir: string): Promise<string> {
  const today = berlinToday();
  const posts: { id: string; title: string; publishAt: string }[] = [];
  for (const id of await listIds(dir, 'news')) {
    const entry = await readEntry(dir, 'news', id);
    const publishAt = entry?.data.publishAt;
    if (!entry || entry.data.archived === true || typeof publishAt !== 'string') continue;
    if (isScheduled({ publishAt }, today))
      posts.push({ id, title: String(entry.data.title), publishAt });
  }
  if (posts.length === 0) return '';
  const lines = posts
    .toSorted((a, b) => a.publishAt.localeCompare(b.publishAt) || a.id.localeCompare(b.id))
    .map((post) => `- „${post.title}“ (${post.id}): ab ${germanDate(post.publishAt)}`);
  return `\n\nGeplante Beiträge (die Live-Seite zeigt sie erst ab dem Tag, die Vorschau schon jetzt mit dem Hinweis „Geplant für …“):\n${lines.join('\n')}`;
}

export async function getPreview(ctx: ToolContext): Promise<ToolResult> {
  if (!(await ctx.repo.hasDraft()))
    return ok(`${NO_DRAFT}${await scheduledPosts(await readDir(ctx))}`);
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
  return ok(`${state}\n\n${list}${await scheduledPosts(ctx.repo.draftDir)}`);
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
