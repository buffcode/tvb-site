import { directorySource } from '@tvb/schema/node';
import { describe, expect, it } from 'vitest';
import { saveHome } from '../src/tools/home.ts';
import { saveEvent } from '../src/tools/save-event.ts';
import { readEntry } from '../src/content-files.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { listDrafts } from '../src/tools/drafts.ts';
import { listContent } from '../src/tools/read.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { git } from '../src/git.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

const venue = (name: string) => ({
  name,
  kind: 'field' as const,
  street: 'Flussweg 1',
  postalCode: '12345',
  city: 'Beispielstadt',
});

describe('archive_content', () => {
  it('archives an entry, commits and restores it with archived false', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    await saveVenue(ctx, venue('Alte Halle'));
    const archived = await archiveContent(ctx, {
      collection: 'venues',
      id: 'alte-halle',
    });
    expect(archived.isError).toBeUndefined();
    expect(
      (await readEntry(directorySource(draftDir), 'venues', 'alte-halle'))?.data.archived,
    ).toBe(true);
    expect((await repo.changes())[0]).toContain('Alte Halle');
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');

    await archiveContent(ctx, {
      collection: 'venues',
      id: 'alte-halle',
      archived: false,
    });
    expect(
      (await readEntry(directorySource(draftDir), 'venues', 'alte-halle'))?.data.archived,
    ).toBe(false);
  });

  it('keeps the markdown body when archiving a post', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    await saveNews(ctx, { title: 'Alt', date: '2026-12-01', text: 'Bleibt' });
    const id = (await repo.changes())[0]?.match(/\((.+)\)/)?.[1] ?? '';
    await archiveContent(ctx, { collection: 'news', id });
    expect((await readEntry(directorySource(draftDir), 'news', id))?.body).toContain('Bleibt');
  });

  it('refuses an unknown id without creating anything', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await archiveContent(ctx, {
      collection: 'venues',
      id: 'gibt-es-nicht',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('gibt es nicht');
    expect(await repo.hasDraft()).toBe(false);
  });

  it('refuses an invalid id', async () => {
    const { ctx } = await createTestPoc();
    const result = await archiveContent(ctx, {
      collection: 'venues',
      id: '../x',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Ungültige ID');
  });
});

describe('list_drafts', () => {
  it('lists nothing before a draft exists', async () => {
    const { ctx, repo } = await createTestPoc();
    expect(await repo.listDrafts()).toEqual([]);
    expect(text(await listDrafts(ctx))).toContain('Keine Entwürfe');
  });

  it('returns the own branch with its ahead count and marks it', async () => {
    const { ctx, repo, contentDir } = await createTestPoc();
    await saveVenue(ctx, venue('Halle A'));
    await saveVenue(ctx, venue('Halle B'));
    await git(contentDir, ['branch', 'draft/max-mustermann', 'main']);
    const drafts = await repo.listDrafts();
    expect(drafts).toContainEqual({ branch: 'draft/erika-muster', ahead: 2 });
    expect(drafts).toContainEqual({ branch: 'draft/max-mustermann', ahead: 0 });
    const out = text(await listDrafts(ctx));
    expect(out).toContain('draft/erika-muster: 2 Änderung(en) (dein Entwurf)');
    expect(out).toContain('draft/max-mustermann: 0 Änderung(en)');
    expect(out).not.toMatch(/max-mustermann.*dein Entwurf/);
  });
});

describe('list_content after archiving', () => {
  it('marks archived entries so they can be found and restored', async () => {
    const { ctx } = await createTestPoc();
    await archiveContent(ctx, { collection: 'news', id: '2026-11-01-saisonstart' });
    const list = text(await listContent(ctx, { collection: 'news' }));
    expect(list).toMatch(/- 2026-11-01-saisonstart: .* \(archiviert\)/);
    expect(list).not.toMatch(/2026-11-17-neue-trainingszeiten.*archiviert/);
  });
});

describe('archive_content and series on the home page', () => {
  it('refuses to archive the last event of a series the home page shows', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveHome(ctx, { sections: [{ type: 'series', series: 'jugendturnier' }] });
    const before = await repo.head();
    const result = await archiveContent(ctx, { collection: 'events', id: 'jugendturnier-2026' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Reihe „jugendturnier“');
    expect(text(result)).toContain('Abschnitt 1 (series)');
    expect(text(result)).toContain('save_home');
    expect(await repo.head()).toBe(before);
  });

  it('archives it when another active event of the series remains', async () => {
    const { ctx } = await createTestPoc();
    await saveHome(ctx, { sections: [{ type: 'events', series: 'jugendturnier' }] });
    const created = await saveEvent(ctx, {
      title: 'Jugendturnier 2027',
      series: 'jugendturnier',
      start: '2027-07-10',
      venue: 'sporthalle-beispiel',
    });
    expect(created.isError).toBeUndefined();
    const result = await archiveContent(ctx, { collection: 'events', id: 'jugendturnier-2026' });
    expect(result.isError).toBeUndefined();
  });
});
