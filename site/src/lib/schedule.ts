import { entryAddress, isScheduled, type ContentStore } from '@tvb/schema';
import { formatDate } from './site.ts';
import type { StatusBadge } from './views.ts';

/** Preview builds (poc sets `SITE_PREVIEW=1` for drafts only) also show scheduled posts. */
export function isPreviewBuild(env: Record<string, string | undefined> = process.env): boolean {
  return env.SITE_PREVIEW === '1';
}

/**
 * The content a build shows: a live build leaves out posts whose `publishAt` is after `today`
 * and redirects to them, so lists, detail pages, menu items and highlights skip them alike.
 * A preview build keeps everything.
 */
export function publishedStore(store: ContentStore, today: string, preview: boolean): ContentStore {
  if (preview) return store;
  const hidden = store.news.filter((post) => isScheduled(post, today));
  if (hidden.length === 0) return store;
  const addresses = new Set(hidden.map((post) => entryAddress('news', post.id)));
  return {
    ...store,
    news: store.news.filter((post) => !isScheduled(post, today)),
    redirects: store.redirects.filter(
      (redirect) => !addresses.has(redirect.to.replace(/#.*$/, '')),
    ),
  };
}

/** Badge „Geplant für …“ of a post that the live site does not show yet (previews only). */
export function scheduledBadge(
  post: { publishAt?: string | undefined },
  today: string,
): StatusBadge | undefined {
  return isScheduled(post, today) && post.publishAt !== undefined
    ? { label: `Geplant für ${formatDate(post.publishAt)}`, tone: 'warning' }
    : undefined;
}
