import { memorySource, teamSchema } from '@tvb/schema';
import { directorySource } from '@tvb/schema/node';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  entryPath,
  listIds,
  readEntry,
  readRedirects,
  readRootFile,
  entryWrite,
} from '../src/content-files.ts';
import { patchShape } from '../src/patch-shape.ts';
import { TEMPLATE_DIR } from './helpers.ts';

describe('content files', () => {
  it('maps collections to their file format', () => {
    expect(entryPath('teams', 'damen-1')).toBe('teams/damen-1.yaml');
    expect(entryPath('news', 'saisonstart')).toBe('news/saisonstart.md');
  });

  it('round-trips YAML with dates, times and seasons as strings', async () => {
    const data = {
      title: 'Fest',
      start: '2026-07-11',
      season: '2025/26',
      time: '20:30',
      postalCode: '46149',
    };
    const write = entryWrite('events', 'fest', { data, body: '' });
    expect(write.path).toBe('events/fest.yaml');
    const source = memorySource(new Map([[write.path, write.content]]));
    expect(await readEntry(source, 'events', 'fest')).toEqual({ data, body: '' });
  });

  it('writes Markdown with frontmatter and reads the body back', async () => {
    const write = entryWrite('news', 'x', {
      data: { title: 'T', date: '2026-12-01' },
      body: 'Hallo **Welt**',
    });
    expect(write).toEqual({
      path: 'news/x.md',
      content: '---\ntitle: T\ndate: 2026-12-01\n---\n\nHallo **Welt**\n',
    });
    expect(
      await readEntry(memorySource(new Map([[write.path, write.content]])), 'news', 'x'),
    ).toEqual({
      data: { title: 'T', date: '2026-12-01' },
      body: 'Hallo **Welt**\n',
    });
  });

  it('returns undefined for a missing entry and lists ids sorted', async () => {
    expect(
      await readEntry(directorySource(TEMPLATE_DIR), 'teams', 'gibt-es-nicht'),
    ).toBeUndefined();
    expect(await listIds(directorySource(TEMPLATE_DIR), 'teams')).toEqual([
      'damen-1',
      'kiga',
      'wd-jugend',
    ]);
    expect(await listIds(directorySource(TEMPLATE_DIR), 'roles')).not.toContain('');
  });
});

describe('patchShape', () => {
  it('makes every field optional and drops defaults', () => {
    const schema = z.object(patchShape(teamSchema));
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ name: 'X' })).toEqual({ name: 'X' });
    expect(Object.keys(patchShape(teamSchema))).toContain('trainingSlots');
  });
});

describe('readers on a memory source', () => {
  it('read entries, ids, redirects and root files without a directory', async () => {
    const source = memorySource(
      new Map([
        ['teams/damen-1.yaml', 'name: 1. Damen\n'],
        ['pages/geschichte.md', '---\ntitle: Geschichte\n---\n\nText\n'],
        ['redirects.yaml', '- from: /alt/\n  to: /neu/\n'],
        ['home.yaml', 'sections: []\n'],
      ]),
    );
    expect(await readEntry(source, 'teams', 'damen-1')).toEqual({
      data: { name: '1. Damen' },
      body: '',
    });
    expect(await readEntry(source, 'pages', 'geschichte')).toEqual({
      data: { title: 'Geschichte' },
      body: 'Text\n',
    });
    expect(await readEntry(source, 'teams', 'fehlt')).toBeUndefined();
    expect(await listIds(source, 'teams')).toEqual(['damen-1']);
    expect(await listIds(source, 'news')).toEqual([]);
    expect(await readRedirects(source)).toEqual([{ from: '/alt/', to: '/neu/' }]);
    expect(await readRootFile(source, 'home.yaml')).toEqual({ sections: [] });
    expect(await readRootFile(source, 'navigation.yaml')).toBeUndefined();
  });
});
