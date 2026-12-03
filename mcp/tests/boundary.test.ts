import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const GIT_ALLOWED = new Set(['local-backend.ts']);
const FS_ALLOWED = new Set([
  'local-backend.ts',
  'snapshot-dir.ts',
  'uploads.ts',
  'status.ts',
  'config.ts',
  'main.ts',
  'git.ts',
  'tools/view-upload.ts',
]);
const DIRECTORY_SOURCE_ALLOWED = new Set(['snapshot-dir.ts']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sources(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : [],
  );
}

describe('storage boundary', () => {
  const files = sources(SRC).map((path) => ({
    name: relative(SRC, path).split('\\').join('/'),
    text: readFileSync(path, 'utf8'),
  }));

  it('runs git only in the local backend', () => {
    const offenders = files
      .filter((f) => /from '\.{1,2}\/(?:\.\.\/)*git\.ts'/.test(f.text) && !GIT_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('touches the file system only where the plan allows it', () => {
    const offenders = files
      .filter(
        (f) =>
          /from 'node:(?:fs|fs\/promises|child_process)'/.test(f.text) && !FS_ALLOWED.has(f.name),
      )
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('builds directory sources only in snapshot-dir.ts', () => {
    const offenders = files
      .filter((f) => /\bdirectorySource\b/.test(f.text) && !DIRECTORY_SOURCE_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });
});
