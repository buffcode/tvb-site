import { memorySource } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../src/backend.ts';
import { overlaySnapshot } from '../src/overlay.ts';

function snapshotOf(files: Record<string, string>): Snapshot {
  const map = new Map(Object.entries(files));
  return {
    ...memorySource(map),
    ref: 'draft/erika',
    commit: 'a'.repeat(40),
    readBytes: async (path) =>
      map.has(path) ? new TextEncoder().encode(map.get(path)) : undefined,
  };
}

describe('overlaySnapshot', () => {
  it('shows writes, hides deletes and keeps the rest', async () => {
    const base = snapshotOf({ 'teams/a.yaml': 'name: A\n', 'teams/b.yaml': 'name: B\n' });
    const next = overlaySnapshot(
      base,
      [
        { path: 'teams/c.yaml', content: 'name: C\n' },
        { path: 'media/c.webp', content: new Uint8Array(2) },
      ],
      ['teams/b.yaml'],
    );
    expect((await next.list('teams'))?.map((e) => e.name)).toEqual(['a.yaml', 'c.yaml']);
    expect((await next.list(''))?.map((e) => e.name)).toEqual(['media', 'teams']);
    expect(await next.readText('teams/b.yaml')).toBeUndefined();
    expect(await next.readText('teams/c.yaml')).toBe('name: C\n');
    expect(await next.size('media/c.webp')).toBe(2);
    expect(next.commit).toBe(base.commit);
  });

  it('drops a folder whose last file is deleted', async () => {
    const next = overlaySnapshot(
      snapshotOf({ 'teams/a.yaml': 'name: A\n', 'pages/x.md': 'x' }),
      [],
      ['teams/a.yaml'],
    );
    expect(await next.list('teams')).toBeUndefined();
    expect((await next.list(''))?.map((e) => e.name)).toEqual(['pages']);
  });
});
