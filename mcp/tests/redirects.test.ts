import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContent, directorySource } from '@tvb/schema';
import { readRedirects } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { listRedirects, removeRedirect, saveRedirect } from '../src/tools/redirects.ts';
import { renameContent } from '../src/tools/rename.ts';
import { savePage } from '../src/tools/save-page.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

describe('save_redirect, list_redirects, remove_redirect', () => {
  it('lists nothing at first, saves, replaces and removes a redirect', async () => {
    const { ctx, repo } = await createTestPoc();
    expect(text(await listRedirects(ctx))).toContain('Keine Weiterleitungen');

    const saved = await saveRedirect(ctx, { from: '/index.php/verein', to: '/geschichte/' });
    expect(saved.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/index.php/verein', to: '/geschichte/' },
    ]);
    expect((await repo.changes())[0]).toContain('/index.php/verein');
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(text(await listRedirects(ctx))).toContain('/index.php/verein → /geschichte/');

    await saveRedirect(ctx, { from: '/index.php/verein', to: '/mitglied-werden/' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/index.php/verein', to: '/mitglied-werden/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);

    const removed = await removeRedirect(ctx, { from: '/index.php/verein' });
    expect(removed.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([]);
    const again = await removeRedirect(ctx, { from: '/index.php/verein' });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain('list_redirects');
  });

  it('refuses invalid addresses and shadowing without leaving a change', async () => {
    const { ctx, repo } = await createTestPoc();
    for (const input of [
      { from: 'kaputt', to: '/geschichte/' },
      { from: '/mannschaften/damen-1/', to: '/' },
      { from: '/a/', to: '/a/' },
    ]) {
      const result = await saveRedirect(ctx, input);
      expect(result.isError).toBe(true);
    }
    expect(await repo.changes()).toEqual([]);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('collapses chains: a new redirect rewrites redirects that pointed to its source', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveRedirect(ctx, { from: '/x/', to: '/alt/' });
    await saveRedirect(ctx, { from: '/alt/', to: '/geschichte/' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/x/', to: '/geschichte/' },
      { from: '/alt/', to: '/geschichte/' },
    ]);
  });
});

describe('automatic redirects', () => {
  it('rename adds old address to new address and rewrites redirects that pointed to the old one', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveRedirect(ctx, { from: '/joomla/damen/', to: '/mannschaften/damen-1/' });
    const result = await renameContent(ctx, {
      collection: 'teams',
      id: 'damen-1',
      newId: 'damen-eins',
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('leitet');
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/joomla/damen/', to: '/mannschaften/damen-eins/' },
      { from: '/mannschaften/damen-1/', to: '/mannschaften/damen-eins/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
    expect(await repo.changes()).toHaveLength(2);
  });

  it('rename of a page redirects /<id>/; renaming back drops the stale redirect', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'pages', id: 'geschichte', newId: 'chronik' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/geschichte/', to: '/chronik/' },
    ]);
    const back = await renameContent(ctx, {
      collection: 'pages',
      id: 'chronik',
      newId: 'geschichte',
    });
    expect(back.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/chronik/', to: '/geschichte/' },
    ]);
  });

  it('rename of a venue adds no redirect', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, {
      name: 'Alte Halle',
      kind: 'hall',
      street: 'Weg 1',
      postalCode: '12345',
      city: 'Ort',
    });
    await renameContent(ctx, { collection: 'venues', id: 'alte-halle', newId: 'neue-halle' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([]);
  });

  it('archive redirects to the overview; restoring removes the entry again', async () => {
    const { ctx, repo } = await createTestPoc();
    const archived = await archiveContent(ctx, { collection: 'teams', id: 'kiga' });
    expect(archived.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
    const page = await archiveContent(ctx, { collection: 'pages', id: 'geschichte' });
    expect(page.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toContainEqual({
      from: '/geschichte/',
      to: '/',
    });

    await archiveContent(ctx, { collection: 'teams', id: 'kiga', archived: false });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/geschichte/', to: '/' },
    ]);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('archive of a venue adds no redirect', async () => {
    const { ctx, repo } = await createTestPoc();
    await archiveContent(ctx, { collection: 'venues', id: 'schule-beispiel' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([]);
  });
});

describe('redirects with a #fragment', () => {
  it('rename rewrites a redirect to the old address with a fragment and keeps the fragment', async () => {
    const { ctx, repo } = await createTestPoc();
    const saved = await saveRedirect(ctx, { from: '/x/', to: '/mannschaften/damen-1/#training' });
    expect(saved.isError).toBeUndefined();
    const result = await renameContent(ctx, {
      collection: 'teams',
      id: 'damen-1',
      newId: 'damen-eins',
    });
    expect(text(result)).toContain('ID geändert');
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/x/', to: '/mannschaften/damen-eins/#training' },
      { from: '/mannschaften/damen-1/', to: '/mannschaften/damen-eins/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('archive rewrites a redirect to the archived address with a fragment', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveRedirect(ctx, { from: '/x/', to: '/mannschaften/kiga/#training' });
    const result = await archiveContent(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/x/', to: '/mannschaften/#training' },
      { from: '/mannschaften/kiga/', to: '/mannschaften/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });
});

describe('renaming an archived entry', () => {
  it('is refused with a hint to restore it first, without changing the draft', async () => {
    const { ctx, repo } = await createTestPoc();
    await archiveContent(ctx, { collection: 'teams', id: 'kiga' });
    const before = await git(repo.draftDir, ['rev-parse', 'HEAD']);
    const result = await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('archiviert');
    expect(text(result)).toContain('archived false');
    expect(await git(repo.draftDir, ['rev-parse', 'HEAD'])).toBe(before);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/' },
    ]);
  });
});

describe('redirects of former ids', () => {
  it('restoring an entry points the redirects of its former ids back at it', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    await archiveContent(ctx, { collection: 'teams', id: 'minis' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/' },
      { from: '/mannschaften/minis/', to: '/mannschaften/' },
    ]);
    const restored = await archiveContent(ctx, {
      collection: 'teams',
      id: 'minis',
      archived: false,
    });
    expect(restored.isError).toBeUndefined();
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/minis/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('follows several renames, also when the entry has a photo named after its id', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
    const recordPath = join(pocDir, 'uploads', `${id}.json`);
    await writeFile(join(pocDir, 'uploads', `${id}.webp`), 'bild');
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.webp` }));
    expect(
      (await saveTeam(ctx, { id: 'kiga', photo: { uploadId: id, alt: 'Team' } })).isError,
    ).toBeUndefined();
    await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    await renameContent(ctx, { collection: 'teams', id: 'minis', newId: 'zwerge' });
    await archiveContent(ctx, { collection: 'teams', id: 'zwerge' });
    await archiveContent(ctx, { collection: 'teams', id: 'zwerge', archived: false });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/zwerge/' },
      { from: '/mannschaften/minis/', to: '/mannschaften/zwerge/' },
    ]);
  });

  it('leaves redirects of other archived entries and redirects set by hand alone', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    await renameContent(ctx, { collection: 'teams', id: 'wd-jugend', newId: 'wd-a' });
    await archiveContent(ctx, { collection: 'teams', id: 'minis' });
    await archiveContent(ctx, { collection: 'teams', id: 'wd-a' });
    await saveRedirect(ctx, { from: '/mannschaften/kiga/', to: '/trainingszeiten/' });
    await archiveContent(ctx, { collection: 'teams', id: 'minis', archived: false });
    await archiveContent(ctx, { collection: 'teams', id: 'wd-a', archived: false });
    await archiveContent(ctx, { collection: 'teams', id: 'wd-a' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/wd-jugend/', to: '/mannschaften/' },
      { from: '/mannschaften/kiga/', to: '/trainingszeiten/' },
      { from: '/mannschaften/wd-a/', to: '/mannschaften/' },
    ]);
  });

  it('skips a former id that is a live entry again', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'pages', id: 'geschichte', newId: 'chronik' });
    await archiveContent(ctx, { collection: 'pages', id: 'chronik' });
    await removeRedirect(ctx, { from: '/geschichte/' });
    const created = await savePage(ctx, { title: 'Geschichte', section: 'club', text: 'Neu' });
    expect(created.isError).toBeUndefined();
    // The new page's own archive redirect must not be taken for one of chronik's former ids.
    await archiveContent(ctx, { collection: 'pages', id: 'geschichte' });
    await archiveContent(ctx, { collection: 'pages', id: 'chronik', archived: false });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/geschichte/', to: '/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('renaming back leaves no self-loop and no stale redirect', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    await renameContent(ctx, { collection: 'teams', id: 'minis', newId: 'kiga' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/mannschaften/minis/', to: '/mannschaften/kiga/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('collapses a chain of three renames onto the last address', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveRedirect(ctx, { from: '/x/', to: '/mannschaften/kiga/' });
    await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    await renameContent(ctx, { collection: 'teams', id: 'minis', newId: 'zwerge' });
    await renameContent(ctx, { collection: 'teams', id: 'zwerge', newId: 'knirpse' });
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([
      { from: '/x/', to: '/mannschaften/knirpse/' },
      { from: '/mannschaften/kiga/', to: '/mannschaften/knirpse/' },
      { from: '/mannschaften/minis/', to: '/mannschaften/knirpse/' },
      { from: '/mannschaften/zwerge/', to: '/mannschaften/knirpse/' },
    ]);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });
});

describe('creating an entry at an address that redirects', () => {
  it('drops the redirect in the same commit and says so', async () => {
    const { ctx, repo } = await createTestPoc();
    await renameContent(ctx, { collection: 'pages', id: 'geschichte', newId: 'chronik' });
    const created = await savePage(ctx, { title: 'Geschichte', section: 'club', text: 'Neu' });
    expect(created.isError, text(created)).toBeUndefined();
    expect(text(created)).toContain(
      'Weiterleitung von /geschichte/ entfernt, die Adresse gehört jetzt dem neuen Eintrag.',
    );
    expect(await readRedirects(directorySource(repo.draftDir))).toEqual([]);
    expect(await git(repo.draftDir, ['show', '--name-only', '--format=', 'HEAD'])).toBe(
      'pages/geschichte.md\nredirects.yaml',
    );
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('says nothing about redirects when changing an existing entry', async () => {
    const { ctx } = await createTestPoc();
    const changed = await savePage(ctx, { id: 'geschichte', text: 'Neu' });
    expect(text(changed)).not.toContain('Weiterleitung');
  });
});
