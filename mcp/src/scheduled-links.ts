import {
  COLLECTION_NAMES,
  collections,
  isScheduled,
  type CollectionName,
  type ContentSource,
} from '@tvb/schema';
import { listIds, readEntry, type RawEntry } from './content-files.ts';
import { berlinToday, germanDate } from './dates.ts';

const POST_LINK = /\/aktuelles\/([a-z0-9]+(?:-[a-z0-9]+)*)\//g;

/** Ids of posts that the texts and fields of an entry link to (`/aktuelles/<id>/`). */
function linkedPosts(entry: RawEntry): Set<string> {
  const text = `${JSON.stringify(entry.data)}\n${entry.body}`;
  return new Set([...text.matchAll(POST_LINK)].flatMap((match) => match[1] ?? []));
}

function entryLabel(collection: CollectionName, id: string, entry: RawEntry): string {
  const name = entry.data.title ?? entry.data.name ?? id;
  return `${collections[collection].label} „${String(name)}“ (${id})`;
}

/** Date from which a post is on the live site, when it is scheduled after today; else undefined. */
function scheduledDate(post: RawEntry | undefined, today: string): string | undefined {
  const publishAt = post?.data.publishAt;
  if (!post || post.data.archived === true || typeof publishAt !== 'string') return undefined;
  return isScheduled({ publishAt }, today) ? publishAt : undefined;
}

const note = (label: string, postId: string, date: string): string =>
  `Hinweis: ${label} verlinkt auf den geplanten Beitrag ${postId}; der Link führt bis ${germanDate(date)} ins Leere.`;

/** Notes for links in `text` (labelled `label`) to posts that are still scheduled. */
export async function scheduledLinkNotesIn(
  source: ContentSource,
  label: string,
  text: string,
): Promise<string[]> {
  const today = berlinToday();
  const notes: string[] = [];
  const ids = new Set([...text.matchAll(POST_LINK)].flatMap((match) => match[1] ?? []));
  for (const postId of ids) {
    const date = scheduledDate(await readEntry(source, 'news', postId), today);
    if (date) notes.push(note(label, postId, date));
  }
  return notes;
}

/**
 * Notes for links that lead nowhere on the live site until a scheduled post appears: links of the
 * saved entry to scheduled posts and, for a scheduled post, links of other entries to it.
 */
export async function scheduledLinkNotes(
  source: ContentSource,
  collection: CollectionName,
  id: string,
): Promise<string[]> {
  const entry = await readEntry(source, collection, id);
  if (!entry) return [];
  const today = berlinToday();
  const notes: string[] = [];
  for (const postId of linkedPosts(entry)) {
    if (collection === 'news' && postId === id) continue;
    const date = scheduledDate(await readEntry(source, 'news', postId), today);
    if (date) notes.push(note(entryLabel(collection, id, entry), postId, date));
  }
  const ownDate = collection === 'news' ? scheduledDate(entry, today) : undefined;
  if (ownDate === undefined) return notes;
  for (const other of COLLECTION_NAMES) {
    for (const otherId of await listIds(source, other)) {
      if (other === collection && otherId === id) continue;
      const linking = await readEntry(source, other, otherId);
      if (linking && linkedPosts(linking).has(id))
        notes.push(note(entryLabel(other, otherId, linking), id, ownDate));
    }
  }
  return notes;
}
