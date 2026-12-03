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
  it('keeps a path that is both written and deleted, as saveChanges commits it', async () => {
    const base = snapshotOf({ 'teams/a.yaml': 'name: A\n' });
    const next = overlaySnapshot(
      base,
      [{ path: 'teams/a.yaml', content: 'name: B\n' }],
      ['teams/a.yaml'],
    );
    expect(await next.readText('teams/a.yaml')).toBe('name: B\n');
    expect((await next.list('teams'))?.map((e) => e.name)).toEqual(['a.yaml']);
  });

  it('reads bytes from writes, hides deleted ones and falls back to the base', async () => {
    const base = snapshotOf({ 'teams/a.yaml': 'name: A\n', 'teams/b.yaml': 'name: B\n' });
    const next = overlaySnapshot(
      base,
      [
        { path: 'media/x.webp', content: new Uint8Array([1, 2, 3]) },
        { path: 'teams/c.yaml', content: 'name: C\n' },
      ],
      ['teams/b.yaml'],
    );
    expect(await next.readBytes('media/x.webp')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await next.readBytes('teams/c.yaml')).toEqual(new TextEncoder().encode('name: C\n'));
    expect(await next.readBytes('teams/b.yaml')).toBeUndefined();
    expect(await next.readBytes('teams/a.yaml')).toEqual(new TextEncoder().encode('name: A\n'));
  });

  it('lists nested folders that only writes imply', async () => {
    const next = overlaySnapshot(
      snapshotOf({ 'pages/x.md': 'x' }),
      [{ path: 'media/fotos/2026/a.webp', content: new Uint8Array(1) }],
      [],
    );
    expect(await next.list('media')).toEqual([{ name: 'fotos', kind: 'directory' }]);
    expect(await next.list('media/fotos')).toEqual([{ name: '2026', kind: 'directory' }]);
    expect(await next.list('media/fotos/2026')).toEqual([{ name: 'a.webp', kind: 'file' }]);
    expect((await next.list(''))?.map((e) => e.name)).toEqual(['media', 'pages']);
  });

  it('keeps a folder whose base files are all deleted when a write lands in it', async () => {
    const next = overlaySnapshot(
      snapshotOf({ 'teams/a.yaml': 'name: A\n', 'teams/alt/b.yaml': 'name: B\n' }),
      [{ path: 'teams/c.yaml', content: 'name: C\n' }],
      ['teams/a.yaml', 'teams/alt/b.yaml'],
    );
    expect(await next.list('teams')).toEqual([{ name: 'c.yaml', kind: 'file' }]);
    expect(await next.list('teams/alt')).toBeUndefined();
  });

  it('reads written bytes as text with their byte order mark, like a file on disk', async () => {
    const next = overlaySnapshot(
      snapshotOf({}),
      [{ path: 'teams/bom.yaml', content: new TextEncoder().encode('\uFEFFname: A\n') }],
      [],
    );
    expect(await next.readText('teams/bom.yaml')).toBe('\uFEFFname: A\n');
  });
});
