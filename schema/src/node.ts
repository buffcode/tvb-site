import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { loadContent, type LoadResult } from './loader.ts';
import type { ContentSource, SourceEntryKind } from './source.ts';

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

/** Loads and validates the content tree in a directory on disk. */
export async function loadContentFromDir(dir: string): Promise<LoadResult> {
  const result = await loadContent(directorySource(dir));
  if (result.ok) return result;
  return {
    ok: false,
    issues: result.issues.map((issue) =>
      issue.file === '.' && issue.message === 'Inhaltsordner nicht gefunden'
        ? { ...issue, file: dir }
        : issue,
    ),
  };
}
