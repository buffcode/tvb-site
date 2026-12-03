import { OVERVIEW_ADDRESS, entryAddress, normalizeAddress } from '@tvb/schema';
import type { CollectionName, Redirect } from '@tvb/schema';

const same = (a: string, b: string): boolean => normalizeAddress(a) === normalizeAddress(b);

/** Splits `/a/#b` into the address `/a/` and the fragment `#b` (empty without one). */
function splitFragment(address: string): [string, string] {
  const index = address.indexOf('#');
  return index === -1 ? [address, ''] : [address.slice(0, index), address.slice(index)];
}

/**
 * Adds `from → to`. An existing redirect for `from` is replaced, redirects that led to `from` (also
 * with a `#fragment`, which they keep) now lead to `to` (no chains), redirects that would lead to themselves and redirects whose source is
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
    .map((item) => {
      const [address, fragment] = splitFragment(item.to);
      if (!same(address, redirect.from)) return item;
      // A fragment of the old target is kept; it wins over one the new target may have.
      const to = fragment ? `${splitFragment(redirect.to)[0]}${fragment}` : redirect.to;
      return { ...item, to };
    })
    .filter((item) => !same(item.from, splitFragment(item.to)[0]));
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

/**
 * Redirects to apply when an entry is archived (or restored); undefined without an address.
 * Restoring also points the redirects of its former ids (`formerIds`, from earlier renames) back at
 * it when they still lead to the overview, the target archiving gave them.
 */
export function archiveRedirects(
  collection: CollectionName,
  id: string,
  archived: boolean,
  formerIds: readonly string[] = [],
): ((list: Redirect[]) => Redirect[]) | undefined {
  const from = entryAddress(collection, id);
  const to = OVERVIEW_ADDRESS[collection];
  if (from === undefined || to === undefined) return undefined;
  if (archived) return (list) => withRedirect(list, { from, to });
  const former = new Set(
    formerIds.flatMap((formerId) => entryAddress(collection, formerId) ?? []).map(normalizeAddress),
  );
  return (list) =>
    withoutRedirect(list, from).map((item) =>
      former.has(normalizeAddress(item.from)) && item.to === to ? { ...item, to: from } : item,
    );
}
