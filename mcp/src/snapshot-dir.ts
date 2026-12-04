import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directorySource } from '@tvb/schema/node';
import type { Snapshot } from './backend.ts';

/** A working tree whose files equal `commit` of `ref` (a clean worktree or the main checkout). */
export function directorySnapshot(dir: string, ref: string, commit: string): Snapshot {
  return {
    ...directorySource(dir),
    ref,
    commit,
    async readBytes(path) {
      try {
        return new Uint8Array(await readFile(join(dir, path)));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Missing, or a part of the path that should be a folder is a file.
        if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
        throw error;
      }
    },
  };
}
