import {
  MEDIA_FILE_PATTERN,
  entryAddress,
  isScheduled,
  normalizeAddress,
  type ContentStore,
} from '@tvb/schema';
import { SITE_URL, formatDate } from './site.ts';
import type { StatusBadge } from './views.ts';

/** Preview builds (poc sets `SITE_PREVIEW=1` for drafts only) also show scheduled posts. */
export function isPreviewBuild(env: Record<string, string | undefined> = process.env): boolean {
  return env.SITE_PREVIEW === '1';
}

/** Path of a redirect target on this site (own absolute URLs too), without anchor or trailing slash. */
function redirectPath(to: string): string {
  const path = to.startsWith(`${SITE_URL}/`) ? to.slice(SITE_URL.length) : to;
  return normalizeAddress(path.replace(/#.*$/, ''));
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
  const addresses = new Set(
    hidden.flatMap((post) => entryAddress('news', post.id) ?? []).map(normalizeAddress),
  );
  return {
    ...store,
    news: store.news.filter((post) => !isScheduled(post, today)),
    redirects: store.redirects.filter((redirect) => !addresses.has(redirectPath(redirect.to))),
  };
}

/** `media/<name>` anywhere in a text; `<name>` as MEDIA_FILE_PATTERN (without its anchors). */
const MEDIA_REF = new RegExp(`media/${MEDIA_FILE_PATTERN.source.slice(1, -1)}`, 'g');
const mediaRefsIn = (value: unknown): Set<string> =>
  new Set(JSON.stringify(value).match(MEDIA_REF) ?? []);

/**
 * Media files (`media/...`) that only scheduled posts use: a live build must not copy them, or
 * they would be reachable by URL before the post's date. Empty in a preview build.
 */
export function scheduledOnlyMedia(
  store: ContentStore,
  today: string,
  preview: boolean,
): Set<string> {
  if (preview) return new Set();
  const scheduled = store.news.filter((post) => isScheduled(post, today));
  if (scheduled.length === 0) return new Set();
  const { media: _files, ...published } = publishedStore(store, today, false);
  const used = mediaRefsIn(published);
  return new Set([...mediaRefsIn(scheduled)].filter((ref) => !used.has(ref)));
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
