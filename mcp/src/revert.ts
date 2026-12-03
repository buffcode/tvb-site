import type { ContentBackend, FileWrite, Snapshot } from './backend.ts';

/** Whether two file contents are equal; a missing file only equals a missing file. */
export const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * Inverse of `commit` applied to `base`: writes and deletes, or a conflict when the draft changed
 * the same file since. A file the draft already holds as it was before the commit stays as it is,
 * like `git revert --no-commit` does; any other change of the draft to that file is a conflict.
 */
export async function revertChanges(
  backend: ContentBackend,
  base: Snapshot,
  commit: string,
): Promise<{ ok: true; writes: FileWrite[]; deletes: string[] } | { ok: false }> {
  const writes: FileWrite[] = [];
  const deletes: string[] = [];
  for (const { path, before, after } of await backend.changesOf(commit)) {
    const current = await base.readBytes(path);
    if (sameBytes(current, before)) continue;
    if (!sameBytes(current, after)) return { ok: false };
    if (before === undefined) deletes.push(path);
    else writes.push({ path, content: before });
  }
  return { ok: true, writes, deletes };
}
