import { MergeCommitError, type ContentBackend, type FileWrite, type Snapshot } from './backend.ts';
import { sameBytes } from './bytes.ts';
import { merge3 } from './merge3.ts';

/**
 * The bytes as text, byte order mark included; undefined when they cannot be merged as lines: a NUL
 * byte (git's sign of binary content, though git only looks at the first 8000 bytes) or invalid
 * UTF-8 (the merge compares decoded lines).
 */
function asText(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Inverse of `commit` applied to `base`: writes and deletes, or a conflict when the draft changed
 * the same file since, like `git revert --no-commit`. A text file the draft changed elsewhere is
 * merged line by line (base: the commit's version, ours: the draft, theirs: the version before the
 * commit); changes that overlap or touch conflict. A file the draft already holds as it was before
 * the commit stays as it is. Binary files, and files the commit or the draft added or deleted,
 * conflict on any other change. A merge commit cannot be reverted and counts as a conflict.
 */
export async function revertChanges(
  backend: ContentBackend,
  base: Snapshot,
  commit: string,
): Promise<{ ok: true; writes: FileWrite[]; deletes: string[] } | { ok: false }> {
  let changes;
  try {
    changes = await backend.changesOf(commit);
  } catch (error) {
    if (error instanceof MergeCommitError) return { ok: false };
    throw error;
  }
  const writes: FileWrite[] = [];
  const deletes: string[] = [];
  for (const { path, before, after } of changes) {
    const current = await base.readBytes(path);
    if (sameBytes(current, before)) continue;
    if (sameBytes(current, after)) {
      if (before === undefined) deletes.push(path);
      else writes.push({ path, content: before });
      continue;
    }
    if (current === undefined || before === undefined || after === undefined) return { ok: false };
    const [ours, theirs, common] = [asText(current), asText(before), asText(after)];
    if (ours === undefined || theirs === undefined || common === undefined) return { ok: false };
    const merged = merge3(common, ours, theirs);
    if (!merged.ok) return { ok: false };
    if (merged.text !== ours) writes.push({ path, content: new TextEncoder().encode(merged.text) });
  }
  return { ok: true, writes, deletes };
}
