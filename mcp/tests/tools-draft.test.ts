import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { statusFile, type BuildStatus } from '../src/status.ts';
import { discardDraft, getPreview, publishDraft } from '../src/tools/draft.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePage } from '../src/tools/save-page.ts';
import { pagesWithPlaceholders } from '../src/legal.ts';
import { REQUIRED_PAGE_IDS } from '@tvb/schema';
import { createUpload } from '../src/uploads.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { join } from 'node:path';
import { createTestPoc, editor } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

async function setStatus(pocDir: string, status: Partial<BuildStatus>) {
  const path = statusFile(pocDir, 'draft/erika-muster');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ updatedAt: new Date().toISOString(), ...status }));
}

const MARKER = 'Musterangaben aus der Vorlage';
const page = (title: string, body: string) =>
  `---\ntitle: ${title}\nsection: legal\n---\n\n${body}\n`;

/** Commits marker-free required pages on main, as the board would after filling them in. */
async function withRealLegalPagesOnMain() {
  const poc = await createTestPoc();
  for (const id of REQUIRED_PAGE_IDS) {
    await writeFile(join(poc.contentDir, 'pages', `${id}.md`), page(id, 'Echte Angaben.'));
  }
  await git(poc.contentDir, [
    'commit',
    '-q',
    '-am',
    'Echte Angaben',
    '--author',
    'V <v@localhost>',
  ]);
  return poc;
}

async function withDraft() {
  const poc = await withRealLegalPagesOnMain();
  await saveNews(poc.ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
  return { ...poc, head: await poc.repo.head() };
}

describe('get_preview', () => {
  it('says when there is no draft yet', async () => {
    const { ctx } = await createTestPoc();
    expect(text(await getPreview(ctx))).toContain('noch keinen Entwurf');
  });

  it('lists the changes and reports the build state', async () => {
    const { ctx, pocDir, head } = await withDraft();
    expect(text(await getPreview(ctx))).toContain('wird gebaut');
    await setStatus(pocDir, { commit: head, state: 'ok' });
    const ready = text(await getPreview(ctx));
    expect(ready).toContain('http://127.0.0.1:4411/');
    expect(ready).toContain('- neu: Nachricht „Neu“ (2026-12-01-neu)');
    await setStatus(pocDir, { commit: head, state: 'failed', log: 'Fehler in Zeile 3' });
    expect(text(await getPreview(ctx))).toContain('Fehler in Zeile 3');
  });
});

describe('publish_draft', () => {
  it('refuses without a fresh green build', async () => {
    const { ctx, pocDir, head } = await withDraft();
    expect((await publishDraft(ctx)).isError).toBe(true);
    await setStatus(pocDir, { commit: 'veraltet', state: 'ok' });
    expect((await publishDraft(ctx)).isError).toBe(true);
    await setStatus(pocDir, { commit: head, state: 'building' });
    expect((await publishDraft(ctx)).isError).toBe(true);
    await setStatus(pocDir, { commit: head, state: 'failed' });
    expect((await publishDraft(ctx)).isError).toBe(true);
  });

  it('fast-forwards live after a green build of the draft head', async () => {
    const { ctx, pocDir, head, contentDir } = await withDraft();
    await setStatus(pocDir, { commit: head, state: 'ok' });
    const result = await publishDraft(ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('http://127.0.0.1:4410/');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(head);
  });

  it('refuses when there is nothing to publish', async () => {
    const { ctx } = await createTestPoc();
    expect(text(await publishDraft(ctx))).toContain('Keine offenen Änderungen');
  });
});

describe('discard_draft', () => {
  it('resets the draft to live', async () => {
    const { ctx, repo } = await withDraft();
    expect((await discardDraft(ctx)).isError).toBeUndefined();
    expect(await repo.changes()).toEqual([]);
  });
});

describe('get_preview grouped changes', () => {
  it('lists one line per entry with its state, title and media', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const upload = await createUpload(pocDir, editor);
    await writeFile(join(pocDir, 'uploads', `${upload.id}.webp`), 'bild');
    const path = join(pocDir, 'uploads', `${upload.id}.json`);
    await writeFile(path, JSON.stringify({ ...upload, file: `${upload.id}.webp` }));
    await saveNews(ctx, {
      title: 'Zwei Mal',
      date: '2026-12-01',
      text: 'A',
      image: { uploadId: upload.id, alt: 'x' },
    });
    await saveNews(ctx, { id: '2026-12-01-zwei-mal', text: 'B' });
    await saveNews(ctx, { id: '2026-12-01-zwei-mal', text: 'C' });
    await saveTeam(ctx, { id: 'damen-1', league: 'Oberliga' });
    await saveTeam(ctx, { id: 'damen-1', league: 'Verbandsliga' });
    await saveVenue(ctx, { id: 'sporthalle-beispiel', name: 'Sporthalle Biefang' });
    await renameContent(ctx, { collection: 'venues', id: 'sporthalle-beispiel' });
    await git(repo.draftDir, ['rm', '-q', 'news/2026-11-01-saisonstart.md']);
    await git(repo.draftDir, ['commit', '-q', '-m', 'weg', '--author', 'E <e@localhost>']);
    await writeFile(join(repo.draftDir, 'media/lose-datei.pdf'), 'pdf');
    await git(repo.draftDir, ['add', 'media/lose-datei.pdf']);
    await git(repo.draftDir, ['commit', '-q', '-m', 'Datei', '--author', 'E <e@localhost>']);

    const lines = text(await getPreview(ctx))
      .split('\n')
      .filter((line) => line.startsWith('- '));
    expect(lines).toEqual(
      expect.arrayContaining([
        '- neu: Nachricht „Zwei Mal“ (2026-12-01-zwei-mal); Datei: media/2026-12-01-zwei-mal.webp',
        '- geändert: Mannschaft „1. Damen“ (damen-1)',
        '- entfernt: Nachricht „Saisonstart der 1. Damen“ (2026-11-01-saisonstart)',
        '- neu: Datei media/lose-datei.pdf',
      ]),
    );
    expect(lines.filter((line) => line.includes('damen-1'))).toHaveLength(1);
    expect(lines.filter((line) => line.includes('zwei-mal'))).toHaveLength(1);
    expect(
      lines.some((line) =>
        /umbenannt: Ort „Sporthalle Biefang“ \(sporthalle-beispiel → sporthalle-biefang\)/.test(
          line,
        ),
      ),
    ).toBe(true);
    expect(text(await getPreview(ctx))).not.toContain('(2026-12-01-zwei-mal)\n- ');
  });
});

async function greenBuild(ctx: Parameters<typeof publishDraft>[0], pocDir: string) {
  await setStatus(pocDir, { commit: await ctx.repo.head(), state: 'ok' });
}

/** Commits template text with the marker into required pages on main, before the draft exists. */
async function withPlaceholdersOnMain(ids: string[]) {
  const poc = await createTestPoc();
  for (const id of ids) {
    await writeFile(
      join(poc.contentDir, 'pages', `${id}.md`),
      page(id, `${MARKER}. Bitte ersetzen.`),
    );
  }
  await git(poc.contentDir, ['commit', '-q', '-am', 'Vorlage', '--author', 'V <v@localhost>']);
  return poc;
}

describe('publish_draft and template placeholders', () => {
  it('refuses while a required page holds the template marker and names the pages', async () => {
    const { ctx, pocDir, contentDir } = await withPlaceholdersOnMain(['impressum', 'datenschutz']);
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(ctx, pocDir);
    const before = await git(contentDir, ['rev-parse', 'main']);

    const result = await publishDraft(ctx);
    expect(result.isError).toBe(true);
    const message = text(result);
    expect(message).toContain('Musterangaben');
    expect(message).toContain('impressum');
    expect(message).toContain('datenschutz');
    expect(message).not.toContain('praevention');
    expect(message).toContain('save_page');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(before);
  });

  it('reads the draft: replacing the text with save_page allows publishing', async () => {
    const { ctx, pocDir, contentDir } = await withPlaceholdersOnMain(['impressum', 'datenschutz']);
    await savePage(ctx, { id: 'impressum', text: 'Echte Angaben des Vereins.' });
    await savePage(ctx, { id: 'datenschutz', text: 'Echte Datenschutzerklärung.' });
    await greenBuild(ctx, pocDir);

    const result = await publishDraft(ctx);
    expect(text(result)).toContain('Veröffentlicht');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(await ctx.repo.head());
  });

  it('refuses when the draft brings the marker back although main is clean', async () => {
    const { ctx, pocDir, contentDir } = await withRealLegalPagesOnMain();
    await savePage(ctx, { id: 'praevention', text: `${MARKER}. Bitte ersetzen.` });
    await greenBuild(ctx, pocDir);
    const before = await git(contentDir, ['rev-parse', 'main']);

    const result = await publishDraft(ctx);
    expect(result.isError).toBe(true);
    const message = text(result);
    expect(message).toContain('praevention');
    expect(message).not.toContain('impressum');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(before);
  });

  it('blocks the template as shipped until the board fills in the imprint', async () => {
    const { ctx, pocDir } = await createTestPoc();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(ctx, pocDir);
    const message = text(await publishDraft(ctx));
    expect(message).toContain('impressum');
    expect(message).not.toContain('datenschutz');
  });

  it('skips a missing required page but fails closed on other git errors', async () => {
    const { ctx } = await withRealLegalPagesOnMain();
    await git(await ctx.repo.ensureDraft(), ['rm', '-q', 'pages/praevention.md']);
    await git(ctx.repo.draftDir, ['commit', '-q', '-m', 'weg', '--author', 'E <e@localhost>']);
    expect(await pagesWithPlaceholders(ctx.repo.draftDir, await ctx.repo.head())).toEqual([]);
    await expect(
      pagesWithPlaceholders(ctx.repo.draftDir, '0123456789abcdef0123456789abcdef01234567'),
    ).rejects.toThrow();
  });
});
