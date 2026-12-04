export type SourceEntryKind = 'file' | 'directory' | 'symlink' | 'other';
export interface SourceEntry {
  name: string;
  kind: SourceEntryKind;
}
/** Read access to a content tree; paths are relative, `''` is the root, `/` separates folders. */
export interface ContentSource {
  /** Entries of a folder; undefined when the folder does not exist. Throws when it cannot be read. */
  list(path: string): Promise<SourceEntry[] | undefined>;
  /** Size of a file in bytes; undefined when it does not exist. */
  size(path: string): Promise<number | undefined>;
  /** Text of a file (UTF-8); undefined when it does not exist. */
  readText(path: string): Promise<string | undefined>;
}

/** A remote source could not be read (outage, rate limit); not the content's fault. */
export class SourceUnavailableError extends Error {}

/** A content tree held in memory: text files as strings, media as bytes. */
export function memorySource(files: ReadonlyMap<string, string | Uint8Array>): ContentSource {
  const decoder = new TextDecoder();
  return {
    async list(path) {
      const prefix = path === '' ? '' : `${path}/`;
      const names = new Map<string, SourceEntryKind>();
      for (const file of files.keys()) {
        if (!file.startsWith(prefix)) continue;
        const [name, ...rest] = file.slice(prefix.length).split('/');
        if (name) names.set(name, rest.length > 0 ? 'directory' : 'file');
      }
      if (names.size === 0) return undefined;
      return [...names]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([name, kind]) => ({ name, kind }));
    },
    async size(path) {
      const value = files.get(path);
      if (value === undefined) return undefined;
      return typeof value === 'string'
        ? new TextEncoder().encode(value).byteLength
        : value.byteLength;
    },
    async readText(path) {
      const value = files.get(path);
      if (value === undefined) return undefined;
      return typeof value === 'string' ? value : decoder.decode(value);
    },
  };
}
