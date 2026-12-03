import { describe, expect, it } from 'vitest';
import { loadContent, directorySource } from '@tvb/schema';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePage } from '../src/tools/save-page.ts';
import { savePerson } from '../src/tools/save-person.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;
const count = (dir: string) => git(dir, ['rev-list', '--count', 'HEAD']);

async function expectUntouched(repo: { draftDir: string }, before: string) {
  expect(await count(repo.draftDir)).toBe(before);
  expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
}

describe('rename_content', () => {
  it('moves a venue to the id of its new name and rewrites every reference', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'sporthalle-beispiel',
      name: 'Sporthalle Biefang',
    });
    const before = await count(repo.draftDir);
    const result = await renameContent(ctx, {
      collection: 'venues',
      id: 'sporthalle-beispiel',
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('sporthalle-biefang');
    const dir = repo.draftDir;
    expect(await readEntry(directorySource(dir), 'venues', 'sporthalle-beispiel')).toBeUndefined();
    expect((await readEntry(directorySource(dir), 'venues', 'sporthalle-biefang'))?.data.name).toBe(
      'Sporthalle Biefang',
    );
    const team = await readEntry(directorySource(dir), 'teams', 'damen-1');
    const slots = team?.data.trainingSlots as { venue: string }[];
    expect(slots.map((s) => s.venue)).toEqual(['sporthalle-biefang', 'sporthalle-biefang']);
    expect(
      (await readEntry(directorySource(dir), 'events', 'jugendturnier-2026'))?.data.venue,
    ).toBe('sporthalle-biefang');
    expect(
      (await readEntry(directorySource(dir), 'departments', 'tischtennis'))?.data.trainingSlots,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ venue: 'schule-beispiel' })]));
    expect((await loadContent(dir)).ok).toBe(true);
    expect(Number(await count(dir))).toBe(Number(before) + 1);
    expect((await repo.changes())[0]).toBe('Ort: ID sporthalle-beispiel → sporthalle-biefang');
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });

  it('rewrites department slots of a renamed venue', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, {
      collection: 'venues',
      id: 'schule-beispiel',
      newId: 'grundschule',
    });
    const dir = repo.draftDir;
    expect(
      JSON.stringify((await readEntry(directorySource(dir), 'departments', 'tischtennis'))?.data),
    ).toContain('grundschule');
    expect(
      JSON.stringify((await readEntry(directorySource(dir), 'teams', 'kiga'))?.data),
    ).toContain('grundschule');
    expect((await loadContent(dir)).ok).toBe(true);
  });

  it('updates coaches and leaders when a role is renamed', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, {
      collection: 'roles',
      id: 'trainer-damen-1',
      newId: 'trainerteam-damen-1',
    });
    await renameContent(ctx, {
      collection: 'roles',
      id: 'leitung-tischtennis',
      newId: 'tischtennis-leitung',
    });
    const dir = repo.draftDir;
    expect((await readEntry(directorySource(dir), 'teams', 'damen-1'))?.data.coaches).toEqual([
      'trainerteam-damen-1',
    ]);
    expect((await readEntry(directorySource(dir), 'departments', 'tischtennis'))?.data.leader).toBe(
      'tischtennis-leitung',
    );
    expect((await loadContent(dir)).ok).toBe(true);
  });

  it('updates the people of roles when a person is renamed', async () => {
    const { ctx, repo } = await createTestPoc();
    await savePerson(ctx, { id: 'max-mustermann', name: 'Max Muster' });
    await renameContent(ctx, { collection: 'people', id: 'max-mustermann' });
    const dir = repo.draftDir;
    expect((await readEntry(directorySource(dir), 'roles', 'kasse'))?.data.people).toEqual([
      'max-muster',
    ]);
    expect(
      (await readEntry(directorySource(dir), 'roles', 'trainer-damen-1'))?.data.people,
    ).toEqual(['max-muster']);
    expect((await readEntry(directorySource(dir), 'roles', 'vorsitz'))?.data.people).toEqual([
      'erika-mustermann',
    ]);
    expect((await loadContent(dir)).ok).toBe(true);
  });

  it('rewrites internal links on whole path segments only', async () => {
    const { ctx, repo } = await createTestPoc();
    await savePage(ctx, {
      id: 'geschichte',
      text:
        '[Halle](/hallen/#sporthalle-beispiel) [Damen](/mannschaften/damen-1/#termine) ' +
        '[Zehn](/mannschaften/damen-10/) [Halle 2](/hallen/#sporthalle-beispiel-2)',
    });
    await renameContent(ctx, {
      collection: 'teams',
      id: 'damen-1',
      newId: 'damen-eins',
    });
    await renameContent(ctx, {
      collection: 'venues',
      id: 'sporthalle-beispiel',
      newId: 'sporthalle-biefang',
    });
    const body =
      (await readEntry(directorySource(repo.draftDir), 'pages', 'geschichte'))?.body ?? '';
    expect(body).toContain('(/hallen/#sporthalle-biefang)');
    expect(body).toContain('(/mannschaften/damen-eins/#termine)');
    expect(body).toContain('(/mannschaften/damen-10/)');
    expect(body).toContain('(/hallen/#sporthalle-beispiel-2)');
  });

  it('rewrites links in text fields of data entries and renamed pages', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'schule-beispiel',
      directions: 'Siehe [Halle](/hallen/#sporthalle-beispiel).',
    });
    await renameContent(ctx, {
      collection: 'venues',
      id: 'sporthalle-beispiel',
      newId: 'halle',
    });
    expect(
      (await readEntry(directorySource(repo.draftDir), 'venues', 'schule-beispiel'))?.data
        .directions,
    ).toBe('Siehe [Halle](/hallen/#halle).');
    await savePage(ctx, { id: 'geschichte', text: '[Ich](/geschichte/)' });
    await renameContent(ctx, {
      collection: 'pages',
      id: 'geschichte',
      newId: 'chronik',
    });
    expect((await readEntry(directorySource(repo.draftDir), 'pages', 'chronik'))?.body).toContain(
      '(/chronik/)',
    );
  });

  it('refuses bad requests and leaves no commit and a clean tree', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'sporthalle-beispiel',
      name: 'Sporthalle Beispiel',
    });
    const before = await count(repo.draftDir);
    const cases: [Parameters<typeof renameContent>[1], string][] = [
      [{ collection: 'venues', id: 'gibt-es-nicht', newId: 'neu' }, 'gibt es nicht'],
      [
        {
          collection: 'venues',
          id: 'sporthalle-beispiel',
          newId: 'schule-beispiel',
        },
        'schon vergeben',
      ],
      [{ collection: 'pages', id: 'impressum', newId: 'imprint' }, 'Pflichtseite'],
      [{ collection: 'venues', id: '../x', newId: 'neu' }, 'Ungültige ID'],
      [{ collection: 'venues', id: 'sporthalle-beispiel', newId: '../x' }, 'Ungültige ID'],
    ];
    for (const [input, message] of cases) {
      const result = await renameContent(ctx, input);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(message);
      await expectUntouched(repo, before);
    }
  });

  it('does not create a draft when it refuses', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await renameContent(ctx, {
      collection: 'venues',
      id: 'nope',
      newId: 'neu',
    });
    expect(result.isError).toBe(true);
    expect(await repo.hasDraft()).toBe(false);
  });

  it('restores everything when the result fails validation', async () => {
    const { ctx, repo } = await createTestPoc();
    await savePage(ctx, { id: 'geschichte', text: 'Text' });
    const before = await count(repo.draftDir);
    const result = await renameContent(ctx, {
      collection: 'pages',
      id: 'geschichte',
      newId: 'termine',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Nicht gespeichert');
    await expectUntouched(repo, before);
    expect(await readEntry(directorySource(repo.draftDir), 'pages', 'geschichte')).toBeDefined();
    expect(await readEntry(directorySource(repo.draftDir), 'pages', 'termine')).toBeUndefined();
  });

  it('defaults a news id to date and title like save_news', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveNews(ctx, {
      id: '2026-11-01-saisonstart',
      title: 'Saisonauftakt',
      date: '2026-11-01',
      text: 'Neu.',
    });
    const result = await renameContent(ctx, {
      collection: 'news',
      id: '2026-11-01-saisonstart',
    });
    expect(result.isError).toBeUndefined();
    expect(
      await readEntry(directorySource(repo.draftDir), 'news', '2026-11-01-saisonauftakt'),
    ).toBeDefined();
  });

  it('answers normally when the id already matches the name', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await renameContent(ctx, {
      collection: 'venues',
      id: 'sporthalle-beispiel',
      newId: 'sporthalle-beispiel',
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe('Die Adresse passt bereits zum Namen.');
    expect(await repo.hasDraft()).toBe(false);
  });
});

describe('rename_content answer for entries without an own page', () => {
  it('does not talk about venues when renaming a person', async () => {
    const { ctx } = await createTestPoc();
    await savePerson(ctx, { id: 'max-mustermann', name: 'Max Neumann' });
    const result = await renameContent(ctx, { collection: 'people', id: 'max-mustermann' });
    const answer = resultText(result);
    expect(result.isError).toBeUndefined();
    expect(answer).not.toContain('Orte');
    expect(answer).toContain('keine eigene Seite');
  });
});
