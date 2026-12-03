import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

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

/** The path does not exist, or a part of it that should be a folder is a file. */
const missing = (error: unknown) => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

function kindOf(entry: Dirent): SourceEntryKind {
  if (entry.isSymbolicLink()) return 'symlink';
  if (entry.isDirectory()) return 'directory';
  return entry.isFile() ? 'file' : 'other';
}

/** A content tree on disk; symbolic links are reported as such and never followed. */
export function directorySource(dir: string): ContentSource {
  return {
    async list(path) {
      try {
        const entries = await readdir(join(dir, path), { withFileTypes: true });
        return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async size(path) {
      try {
        return (await stat(join(dir, path))).size;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async readText(path) {
      try {
        return await readFile(join(dir, path), 'utf8');
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
  };
}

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
