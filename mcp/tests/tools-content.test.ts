import { directorySource } from '@tvb/schema/node';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { getContent, listContent } from '../src/tools/read.ts';
import { saveEvent } from '../src/tools/save-event.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePage } from '../src/tools/save-page.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

describe('read tools', () => {
  it('lists ids with titles or names, from the draft once it exists', async () => {
    const { ctx } = await createTestPoc();
    expect(text(await listContent(ctx, { collection: 'teams' }))).toContain('- damen-1: 1. Damen');
    await saveNews(ctx, { title: 'Neu im Entwurf', date: '2026-12-01', text: 'Text' });
    expect(text(await listContent(ctx, { collection: 'news' }))).toContain(
      '2026-12-01-neu-im-entwurf',
    );
  });

  it('reads the draft even when its working tree is gone, and creates no draft to read', async () => {
    const { ctx, repo, contentDir, draftDir } = await createTestPoc();
    await getContent(ctx, { collection: 'teams', id: 'damen-1' });
    expect(await repo.hasDraft()).toBe(false);
    await saveTeam(ctx, { id: 'damen-1', name: 'Damen Entwurf' });
    await git(contentDir, ['worktree', 'remove', '--force', draftDir]);
    expect(text(await getContent(ctx, { collection: 'teams', id: 'damen-1' }))).toContain(
      'name: Damen Entwurf',
    );
    expect(text(await listContent(ctx, { collection: 'teams' }))).toContain(
      '- damen-1: Damen Entwurf',
    );
  });

  it('returns the raw file and refuses unknown or unsafe ids', async () => {
    const { ctx } = await createTestPoc();
    expect(text(await getContent(ctx, { collection: 'teams', id: 'damen-1' }))).toContain(
      'name: 1. Damen',
    );
    expect((await getContent(ctx, { collection: 'teams', id: 'nope' })).isError).toBe(true);
    expect((await getContent(ctx, { collection: 'teams', id: '../x' })).isError).toBe(true);
  });
});

async function receiveUpload(
  ctx: Parameters<typeof requestUpload>[0],
  pocDir: string,
  ext: string,
) {
  const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'bild');
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

describe('save_news', () => {
  it('derives the id from date and title and writes the body', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveNews(ctx, {
      title: 'Sieg für die Damen',
      date: '2026-12-01',
      text: 'Toll!',
      teams: ['damen-1'],
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(
      directorySource(draftDir),
      'news',
      '2026-12-01-sieg-fuer-die-damen',
    );
    expect(entry).toEqual({
      data: { title: 'Sieg für die Damen', date: '2026-12-01', teams: ['damen-1'] },
      body: 'Toll!\n',
    });
  });

  it('explains in request_upload that photos and PDFs can be sent and which tools take the id', async () => {
    const { ctx } = await createTestPoc();
    const message = text(await requestUpload(ctx));
    expect(message).toContain('Foto');
    expect(message).toContain('PDF');
    for (const tool of ['save_news', 'save_person', 'save_team', 'save_sponsor', 'save_document'])
      expect(message).toContain(tool);
  });

  it('adds an uploaded photo as media/<id>.<ext> and marks the upload used', async () => {
    const { ctx, pocDir, draftDir, contentDir } = await createTestPoc();
    const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
    const recordPath = join(pocDir, 'uploads', `${id}.json`);
    const webp = await readFile(join(contentDir, 'media/sprungwurf.webp'));
    await writeFile(join(pocDir, 'uploads', `${id}.webp`), webp);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.webp` }));

    const result = await saveNews(ctx, {
      title: 'Mit Foto',
      date: '2026-12-01',
      text: 'Text',
      image: { uploadId: id, alt: 'Sprungwurf' },
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'news', '2026-12-01-mit-foto');
    expect(entry?.data.image).toEqual({
      file: 'media/2026-12-01-mit-foto.webp',
      alt: 'Sprungwurf',
    });
    expect(JSON.parse(await readFile(recordPath, 'utf8')).usedAt).toBeTruthy();
  });

  it('keeps only one media file per post when the photo format changes', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const post = { title: 'Foto', date: '2026-12-01', text: 'Text' };
    const webp = await receiveUpload(ctx, pocDir, 'webp');
    await saveNews(ctx, { ...post, image: { uploadId: webp, alt: 'A' } });
    const png = await receiveUpload(ctx, pocDir, 'png');
    const result = await saveNews(ctx, {
      ...post,
      id: '2026-12-01-foto',
      image: { uploadId: png, alt: 'A' },
    });
    expect(result.isError).toBeUndefined();
    const media = (await readdir(join(draftDir, 'media'))).filter((name) =>
      name.startsWith('2026-12-01-foto.'),
    );
    expect(media).toEqual(['2026-12-01-foto.png']);
    const entry = await readEntry(directorySource(draftDir), 'news', '2026-12-01-foto');
    expect(entry?.data.image).toMatchObject({ file: 'media/2026-12-01-foto.png' });
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('does not overwrite an existing post when a new one gets the same id', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const post = { title: 'Doppelt', date: '2026-12-01', text: 'Original' };
    await saveNews(ctx, post);
    const result = await saveNews(ctx, { ...post, text: 'Neu' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(
      '„Doppelt“ gibt es schon (ID 2026-12-01-doppelt). Zum Ändern die id angeben',
    );
    expect((await readEntry(directorySource(draftDir), 'news', '2026-12-01-doppelt'))?.body).toBe(
      'Original\n',
    );
    const replaced = await saveNews(ctx, { ...post, id: '2026-12-01-doppelt', text: 'Ersetzt' });
    expect(replaced.isError).toBeUndefined();
  });

  it('keeps image, teams and text when only one field is changed', async () => {
    const { ctx, draftDir, ensureDraft } = await createTestPoc();
    const id = '2026-11-01-saisonstart';
    const before = await readEntry(directorySource(await ensureDraft()), 'news', id);
    const result = await saveNews(ctx, { id, title: 'Saisonstart der Damen' });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'news', id);
    expect(entry?.data.title).toBe('Saisonstart der Damen');
    expect(entry?.data.image).toEqual(before?.data.image);
    expect(entry?.data.teams).toEqual(['damen-1']);
    expect(entry?.data.date).toBe(before?.data.date);
    expect(entry?.body).toBe(before?.body);

    const text2 = await saveNews(ctx, { id, text: 'Neuer Text' });
    expect(text2.isError).toBeUndefined();
    const changed = await readEntry(directorySource(draftDir), 'news', id);
    expect(changed?.body).toBe('Neuer Text\n');
    expect(changed?.data.image).toEqual(before?.data.image);
    expect(changed?.data.teams).toEqual(['damen-1']);
  });

  it('asks for the missing fields when creating a post', async () => {
    const { ctx, repo } = await createTestPoc();
    for (const input of [
      { title: 'Ohne Text', date: '2026-12-01' },
      { title: 'Ohne Datum', text: 'T' },
      { date: '2026-12-01', text: 'T' },
      { id: '2026-12-01-neu-mit-id', title: 'X', date: '2026-12-01' },
    ]) {
      const result = await saveNews(ctx, input);
      expect(result.isError, JSON.stringify(input)).toBe(true);
      expect(text(result)).toContain('Ein neuer Beitrag braucht');
    }
    expect(await repo.changes()).toEqual([]);
    const created = await saveNews(ctx, {
      id: '2026-12-01-neu-mit-id',
      title: 'X',
      date: '2026-12-01',
      text: 'T',
    });
    expect(created.isError).toBeUndefined();
  });

  it('requires exactly one image source', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveNews(ctx, {
      title: 'X',
      date: '2026-12-01',
      text: 'T',
      image: { alt: 'a' },
    });
    expect(text(result)).toContain('genau eines');
  });
});

describe('save_event', () => {
  it('creates an event with an id from the title', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveEvent(ctx, {
      title: 'Weihnachtsfeier',
      start: '2026-12-19',
      end: '2026-12-19',
      venue: 'sporthalle-beispiel',
    });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(draftDir), 'events', 'weihnachtsfeier')).toBeDefined();
  });

  it('saves a cancelled event with a time and without an end date', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveEvent(ctx, {
      title: 'Spielabend',
      start: '2026-12-19',
      time: '18:00',
      endTime: '21:00',
      status: 'cancelled',
      venue: 'sporthalle-beispiel',
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'events', 'spielabend');
    expect(entry?.data).toMatchObject({ status: 'cancelled', time: '18:00', endTime: '21:00' });
    expect(entry?.data).not.toHaveProperty('end');
  });

  it('merges given fields into an existing event and keeps the rest', async () => {
    const { ctx, draftDir, ensureDraft } = await createTestPoc();
    const before = await readEntry(
      directorySource(await ensureDraft()),
      'events',
      'jugendturnier-2026',
    );
    await saveEvent(ctx, { id: 'jugendturnier-2026', start: '2026-07-18', end: '2026-07-19' });
    const entry = await readEntry(directorySource(draftDir), 'events', 'jugendturnier-2026');
    for (const key of ['ageClasses', 'fees', 'schedule']) {
      expect(entry?.data[key]).toEqual(before?.data[key]);
    }
    expect(entry?.data).toMatchObject({
      title: 'Jugendturnier 2026',
      start: '2026-07-18',
      end: '2026-07-19',
      venue: 'sporthalle-beispiel',
    });
  });

  it('keeps a moved one-day event on one day', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveEvent(ctx, {
      title: 'Weihnachtsfeier',
      start: '2026-12-20',
      end: '2026-12-20',
      venue: 'sporthalle-beispiel',
    });
    const result = await saveEvent(ctx, { id: 'weihnachtsfeier', start: '2026-12-18' });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'events', 'weihnachtsfeier');
    expect(entry?.data.start).toBe('2026-12-18');
    expect(entry?.data).not.toHaveProperty('end');
  });

  it('keeps the end of a multi-day event when only the start moves', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveEvent(ctx, { id: 'jugendturnier-2026', start: '2026-07-10' });
    const entry = await readEntry(directorySource(draftDir), 'events', 'jugendturnier-2026');
    expect(entry?.data).toMatchObject({ start: '2026-07-10', end: '2026-07-12' });
  });

  it('removes an optional field sent as null', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveEvent(ctx, {
      title: 'Spielabend',
      start: '2026-12-19',
      time: '18:00',
      endTime: '21:00',
      venue: 'sporthalle-beispiel',
    });
    const result = await saveEvent(ctx, { id: 'spielabend', endTime: null });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'events', 'spielabend');
    expect(entry?.data).not.toHaveProperty('endTime');
    expect(entry?.data.time).toBe('18:00');
  });

  it('sets and removes the date of a page (updated)', async () => {
    const { ctx, draftDir } = await createTestPoc();
    expect(
      (await savePage(ctx, { id: 'geschichte', updated: '2026-12-03' })).isError,
    ).toBeUndefined();
    expect((await readEntry(directorySource(draftDir), 'pages', 'geschichte'))?.data.updated).toBe(
      '2026-12-03',
    );
    expect((await savePage(ctx, { id: 'geschichte', updated: '3.12.2026' })).isError).toBe(true);
    await savePage(ctx, { id: 'geschichte', updated: null });
    expect(
      (await readEntry(directorySource(draftDir), 'pages', 'geschichte'))?.data,
    ).not.toHaveProperty('updated');
  });

  it('marks cancelled and postponed events in the list', async () => {
    const { ctx } = await createTestPoc();
    const base = { start: '2026-12-19', venue: 'sporthalle-beispiel' };
    await saveEvent(ctx, { ...base, title: 'Spielabend', status: 'cancelled' });
    await saveEvent(ctx, { ...base, title: 'Grillfest', status: 'postponed' });
    const list = text(await listContent(ctx, { collection: 'events' }));
    expect(list).toContain('- spielabend: Spielabend (abgesagt)');
    expect(list).toContain('- grillfest: Grillfest (verschoben)');
    expect(list).toMatch(/- jugendturnier-2026: Jugendturnier 2026$/m);
  });

  it('rejects ids that are not plain slugs', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveEvent(ctx, { id: '../x', start: '2026-12-19', end: '2026-12-19' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Ungültige ID');
  });

  it('returns validation issues for an unknown venue', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveEvent(ctx, {
      title: 'Fest',
      start: '2026-12-19',
      end: '2026-12-19',
      venue: 'gibt-es-nicht',
    });
    expect(result.isError).toBe(true);
  });
});

describe('save_team', () => {
  it('replaces the training slots of an existing team', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const trainingSlots = [
      { weekday: 'wed' as const, start: '18:00', end: '19:30', venue: 'sporthalle-beispiel' },
    ];
    const result = await saveTeam(ctx, { id: 'damen-1', trainingSlots });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'teams', 'damen-1');
    expect(entry?.data.trainingSlots).toEqual(trainingSlots);
    expect(entry?.data.name).toBe('1. Damen');
  });

  it('refuses a new team without the required fields and lists the issues in German', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveTeam(ctx, { id: 'herren-9', name: 'Herren 9' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Nicht gespeichert');
    expect(text(result)).toContain('teams/herren-9.yaml');
  });

  it('creates a team with an unknown id when all required fields are given', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveTeam(ctx, {
      id: 'herren-9',
      name: 'Herren 9',
      gender: 'male',
      ageClass: 'senior',
      season: '2025/26',
      matchMode: 'none',
    });
    expect(result.isError).toBeUndefined();
    expect((await readEntry(directorySource(draftDir), 'teams', 'herren-9'))?.data.name).toBe(
      'Herren 9',
    );
  });
});

describe('save_team id guard', () => {
  it('rejects ids that are not plain slugs', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveTeam(ctx, { id: '../x' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Ungültige ID');
  });
});

describe('SEO fields', () => {
  const seo = {
    seoTitle: 'Handball für Kindergartenkinder',
    seoDescription:
      'Die KiGa-Liga des TV Biefang 1912 spielt samstags – Ballspiele für die Kleinsten.',
  };

  it('saves and removes seoTitle and seoDescription on pages, news and teams', async () => {
    const { ctx, draftDir } = await createTestPoc();
    expect((await savePage(ctx, { id: 'geschichte', ...seo })).isError).toBeUndefined();
    expect((await saveTeam(ctx, { id: 'kiga', ...seo })).isError).toBeUndefined();
    expect((await saveNews(ctx, { id: '2026-11-01-saisonstart', ...seo })).isError).toBeUndefined();
    for (const [collection, id] of [
      ['pages', 'geschichte'],
      ['teams', 'kiga'],
      ['news', '2026-11-01-saisonstart'],
    ] as const) {
      expect((await readEntry(directorySource(draftDir), collection, id))?.data, id).toMatchObject(
        seo,
      );
    }
    await savePage(ctx, { id: 'geschichte', seoTitle: null, seoDescription: null });
    const page = await readEntry(directorySource(draftDir), 'pages', 'geschichte');
    expect(page?.data.seoTitle).toBeUndefined();
    expect(page?.data.seoDescription).toBeUndefined();
    expect(page?.data.title).toBe('Geschichte');
  });

  it('refuses a description shorter than 50 characters in German', async () => {
    const { ctx } = await createTestPoc();
    const result = await savePage(ctx, { id: 'geschichte', seoDescription: 'Zu kurz.' });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('SEO-Beschreibung: mindestens 50 Zeichen');
  });
});
