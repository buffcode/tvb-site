import { OVERVIEW_ADDRESS, entryAddress, normalizeAddress } from '@tvb/schema';
import type { CollectionName, Redirect } from '@tvb/schema';

const same = (a: string, b: string): boolean => normalizeAddress(a) === normalizeAddress(b);

/**
 * Adds `from → to`. An existing redirect for `from` is replaced, redirects that led to `from` now
 * lead to `to` (no chains), redirects that would lead to themselves and redirects whose source is
 * now a live address (`liveAddress`) are dropped.
 */
export function withRedirect(
  list: readonly Redirect[],
  redirect: Redirect,
  liveAddress?: string,
): Redirect[] {
  const rewritten = list
    .filter((item) => !same(item.from, redirect.from))
    .filter((item) => liveAddress === undefined || !same(item.from, liveAddress))
    .map((item) => (same(item.to, redirect.from) ? { ...item, to: redirect.to } : item))
    .filter((item) => !same(item.from, item.to));
  return [...rewritten, redirect];
}

export function withoutRedirect(list: readonly Redirect[], from: string): Redirect[] {
  return list.filter((item) => !same(item.from, from));
}

/** Redirects to apply when an entry changes its id; undefined for entries without an address. */
export function renameRedirects(
  collection: CollectionName,
  id: string,
  newId: string,
): ((list: Redirect[]) => Redirect[]) | undefined {
  const from = entryAddress(collection, id);
  const to = entryAddress(collection, newId);
  if (from === undefined || to === undefined) return undefined;
  return (list) => withRedirect(list, { from, to }, to);
}

/** Redirects to apply when an entry is archived (or restored); undefined without an address. */
export function archiveRedirects(
  collection: CollectionName,
  id: string,
  archived: boolean,
): ((list: Redirect[]) => Redirect[]) | undefined {
  const from = entryAddress(collection, id);
  const to = OVERVIEW_ADDRESS[collection];
  if (from === undefined || to === undefined) return undefined;
  return archived
    ? (list) => withRedirect(list, { from, to })
    : (list) => withoutRedirect(list, from);
}
