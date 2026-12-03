import type { SourceEntry } from '@tvb/schema';
import type { FileWrite, Snapshot } from './backend.ts';

const encoder = new TextEncoder();
const bytesOf = (content: string | Uint8Array): Uint8Array =>
  typeof content === 'string' ? encoder.encode(content) : content;

/** `base` with planned writes and deletes applied; what the content will be after the commit. */
export function overlaySnapshot(
  base: Snapshot,
  writes: readonly FileWrite[],
  deletes: readonly string[],
): Snapshot {
  const written = new Map(writes.map((write) => [write.path, write.content]));
  const deleted = new Set(deletes.filter((path) => !written.has(path)));

  /** Whether `path` (a file or a folder) still has a file below it after the changes. */
  const hasFiles = async (path: string): Promise<boolean> => {
    if ([...written.keys()].some((file) => file.startsWith(`${path}/`))) return true;
    for (const entry of (await base.list(path)) ?? []) {
      const child = `${path}/${entry.name}`;
      if (entry.kind === 'directory' ? await hasFiles(child) : !deleted.has(child)) return true;
    }
    return false;
  };

  return {
    ref: base.ref,
    commit: base.commit,
    async list(path) {
      const prefix = path === '' ? '' : `${path}/`;
      const entries = new Map<string, SourceEntry>();
      for (const entry of (await base.list(path)) ?? []) {
        const child = `${prefix}${entry.name}`;
        const kept = entry.kind === 'directory' ? await hasFiles(child) : !deleted.has(child);
        if (kept) entries.set(entry.name, entry);
      }
      for (const file of written.keys()) {
        if (!file.startsWith(prefix)) continue;
        const [name, ...rest] = file.slice(prefix.length).split('/');
        if (name) entries.set(name, { name, kind: rest.length > 0 ? 'directory' : 'file' });
      }
      if (entries.size === 0) return undefined;
      return [...entries.values()].toSorted((a, b) => a.name.localeCompare(b.name));
    },
    async size(path) {
      const content = written.get(path);
      if (content !== undefined) return bytesOf(content).byteLength;
      return deleted.has(path) ? undefined : base.size(path);
    },
    async readText(path) {
      const content = written.get(path);
      if (content !== undefined)
        return typeof content === 'string'
          ? content
          : new TextDecoder('utf-8', { ignoreBOM: true }).decode(content);
      return deleted.has(path) ? undefined : base.readText(path);
    },
    async readBytes(path) {
      const content = written.get(path);
      if (content !== undefined) return bytesOf(content);
      return deleted.has(path) ? undefined : base.readBytes(path);
    },
  };
}
