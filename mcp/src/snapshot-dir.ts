import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directorySource } from '@tvb/schema';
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
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
  };
}
