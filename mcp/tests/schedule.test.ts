import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { berlinToday } from '../src/dates.ts';
import { resultText } from '../src/result.ts';
import { describeTarget } from '../src/root-content.ts';
import { getPreview } from '../src/tools/draft.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveFees } from '../src/tools/save-fees.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePage } from '../src/tools/save-page.ts';
import { createTestPoc } from './helpers.ts';

const text = resultText;
const rows = [{ category: 'Erwachsene', amountEur: 50, period: 'quarter' }];

describe('berlinToday', () => {
  it('gives the calendar day in Berlin', () => {
    expect(berlinToday(new Date('2026-12-03T23:30:00Z'))).toBe('2026-12-04');
    expect(berlinToday(new Date('2026-12-03T22:59:00Z'))).toBe('2026-12-03');
  });
});

describe('scheduled posts', () => {
  it('stores publishAt and removes it with null', async () => {
    const { ctx, repo } = await createTestPoc();
    const saved = await saveNews(ctx, {
      title: 'Weihnachtsgruß',
      date: '2099-12-24',
      publishAt: '2099-12-24',
      text: 'Frohe Weihnachten',
    });
    expect(saved.isError).toBeUndefined();
    const id = '2099-12-24-weihnachtsgruss';
    expect((await readEntry(repo.draftDir, 'news', id))?.data.publishAt).toBe('2099-12-24');
    await saveNews(ctx, { id, publishAt: null });
    expect((await readEntry(repo.draftDir, 'news', id))?.data).not.toHaveProperty('publishAt');
  });

  it('lists scheduled posts with their date in get_preview, also after publishing', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveNews(ctx, {
      title: 'Weihnachtsgruß',
      date: '2099-12-24',
      publishAt: '2099-12-24',
      text: 'Frohe Weihnachten',
    });
    await saveNews(ctx, { title: 'Alt', date: '2000-01-01', publishAt: '2000-01-01', text: 'x' });
    const preview = text(await getPreview(ctx));
    const scheduled = preview.slice(preview.indexOf('Geplante Beiträge'));
    expect(scheduled).toContain('- „Weihnachtsgruß“ (2099-12-24-weihnachtsgruss): ab 24.12.2099');
    expect(scheduled).not.toContain('„Alt“');

    await repo.publish(await repo.head());
    const published = text(await getPreview(ctx));
    expect(published).toContain('Keine offenen Änderungen');
    expect(published).toContain('- „Weihnachtsgruß“ (2099-12-24-weihnachtsgruss): ab 24.12.2099');
  });

  it('lists scheduled posts of the live site when there is no draft', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await writeFile(
      join(contentDir, 'news', '2099-01-01-neujahr.md'),
      '---\ntitle: Neujahr\ndate: 2099-01-01\npublishAt: 2099-01-01\n---\nText\n',
    );
    await git(contentDir, ['add', '-A']);
    await git(contentDir, ['commit', '-q', '-m', 'Neujahr', '--author', 'V <v@localhost>']);
    const result = text(await getPreview(ctx));
    expect(result).toContain('noch keinen Entwurf');
    expect(result).toContain('- „Neujahr“ (2099-01-01-neujahr): ab 01.01.2099');
  });

  it('marks a menu or home target that points to a scheduled post', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveNews(ctx, {
      title: 'Weihnachtsgruß',
      date: '2099-12-24',
      publishAt: '2099-12-24',
      text: 'Frohe Weihnachten',
    });
    expect(await describeTarget(repo.draftDir, 'news:2099-12-24-weihnachtsgruss')).toBe(
      '/aktuelles/2099-12-24-weihnachtsgruss/ (GEPLANT: erst ab 24.12.2099 sichtbar, bis dahin zeigt die Website den Punkt nicht)',
    );
  });
});

describe('fee tables valid from a date', () => {
  it('saves validFrom and replaces and refuses an unknown or own table', async () => {
    const { ctx, repo } = await createTestPoc();
    const saved = await saveFees(ctx, {
      title: 'Mitgliedsbeiträge 2027',
      rows,
      validFrom: '2027-01-01',
      replaces: 'beitraege',
    });
    expect(saved.isError).toBeUndefined();
    expect((await readEntry(repo.draftDir, 'fees', 'mitgliedsbeitraege-2027'))?.data).toMatchObject(
      { validFrom: '2027-01-01', replaces: 'beitraege' },
    );
    const unknown = await saveFees(ctx, {
      id: 'mitgliedsbeitraege-2027',
      replaces: 'gibt-es-nicht',
    });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain('Beitragstabelle "gibt-es-nicht" gibt es nicht');
    const own = await saveFees(ctx, {
      id: 'mitgliedsbeitraege-2027',
      replaces: 'mitgliedsbeitraege-2027',
    });
    expect(own.isError).toBe(true);
    expect(text(own)).toContain('sich nicht selbst ersetzen');
  });

  it('rewrites replaces when the replaced table is renamed', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveFees(ctx, { title: 'Neu', rows, validFrom: '2027-01-01', replaces: 'beitraege' });
    const result = await renameContent(ctx, {
      collection: 'fees',
      id: 'beitraege',
      newId: 'mitgliedsbeitraege',
    });
    expect(result.isError).toBeUndefined();
    expect((await readEntry(repo.draftDir, 'fees', 'neu'))?.data.replaces).toBe(
      'mitgliedsbeitraege',
    );
  });
});

describe('links to scheduled posts', () => {
  const post = {
    title: 'Weihnachtsgruß',
    date: '2099-12-24',
    publishAt: '2099-12-24',
    text: 'Frohe Weihnachten',
  };
  const id = '2099-12-24-weihnachtsgruss';
  const note = (entry: string) =>
    `Hinweis: ${entry} verlinkt auf den geplanten Beitrag ${id}; der Link führt bis 24.12.2099 ins Leere.`;

  it('notes a saved text that links to a scheduled post', async () => {
    const { ctx } = await createTestPoc();
    await saveNews(ctx, post);
    const result = await savePage(ctx, {
      title: 'Feiertage',
      text: `Siehe [Gruß](/aktuelles/${id}/).`,
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain(note('Seite „Feiertage“ (feiertage)'));
  });

  it('notes the entries that link to a post when it is saved as scheduled', async () => {
    const { ctx } = await createTestPoc();
    await saveNews(ctx, { ...post, publishAt: undefined });
    await savePage(ctx, { title: 'Feiertage', text: `Siehe [Gruß](/aktuelles/${id}/#text).` });
    const result = await saveNews(ctx, { id, publishAt: '2099-12-24' });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain(note('Seite „Feiertage“ (feiertage)'));
  });

  it('adds no note for a link to a post that is not scheduled', async () => {
    const { ctx } = await createTestPoc();
    await saveNews(ctx, { ...post, publishAt: '2000-01-01' });
    const result = await savePage(ctx, { title: 'Feiertage', text: `[Gruß](/aktuelles/${id}/)` });
    expect(text(result)).not.toContain('geplanten Beitrag');
  });
});
