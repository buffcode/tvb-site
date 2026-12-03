import { directorySource } from '@tvb/schema';
import { access, copyFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { discardEntry } from '../src/tools/discard-entry.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveEvent } from '../src/tools/save-event.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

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

describe('discard_entry', () => {
  it('puts a changed entry back to its live state and commits that', async () => {
    const { ctx, repo, contentDir } = await createTestPoc();
    await saveTeam(ctx, { id: 'damen-1', league: 'Oberliga' });
    await saveTeam(ctx, { id: 'kiga', league: 'Kreisliga' });
    const result = await discardEntry(ctx, { collection: 'teams', id: 'damen-1' });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('damen-1');
    expect(await readFile(join(repo.draftDir, 'teams/damen-1.yaml'), 'utf8')).toBe(
      await readFile(join(contentDir, 'teams/damen-1.yaml'), 'utf8'),
    );
    expect((await readEntry(directorySource(repo.draftDir), 'teams', 'kiga'))?.data.league).toBe(
      'Kreisliga',
    );
    expect(await git(repo.draftDir, ['log', '-1', '--format=%s'])).toBe(
      'Mannschaft: Änderung an damen-1 zurückgenommen',
    );
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(await git(repo.draftDir, ['diff', '--name-only', 'main', 'HEAD'])).toBe(
      'teams/kiga.yaml',
    );
  });

  it('deletes an entry that is not live yet together with its media files', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'webp');
    await saveNews(ctx, {
      title: 'Nur im Entwurf',
      date: '2026-12-01',
      text: 'Text',
      image: { uploadId, alt: 'Bild' },
    });
    const id = '2026-12-01-nur-im-entwurf';
    expect(await exists(join(repo.draftDir, `media/${id}.webp`))).toBe(true);
    const result = await discardEntry(ctx, { collection: 'news', id });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(repo.draftDir), 'news', id)).toBeUndefined();
    expect(await exists(join(repo.draftDir, `media/${id}.webp`))).toBe(false);
    expect(await repo.changes()).toHaveLength(2);
    expect(await git(repo.draftDir, ['diff', '--name-only', 'main', 'HEAD'])).toBe('');
  });

  it('restores media files from live that the draft replaced', async () => {
    const { ctx, repo, pocDir, contentDir } = await createTestPoc();
    await copyFile(join(contentDir, 'media/sprungwurf.webp'), join(contentDir, 'media/kiga.webp'));
    await writeFile(
      join(contentDir, 'teams/kiga.yaml'),
      (await readFile(join(contentDir, 'teams/kiga.yaml'), 'utf8')).replace(
        /photo:[\s\S]*?(?=\n\w|$)/,
        'photo:\n  file: media/kiga.webp\n  alt: Team',
      ),
    );
    await git(contentDir, ['add', '-A']);
    await git(contentDir, ['commit', '-q', '-m', 'Foto', '--author', 'V <v@localhost>']);
    const png = await receiveUpload(ctx, pocDir, 'png');
    const changed = await saveTeam(ctx, { id: 'kiga', photo: { uploadId: png, alt: 'Neu' } });
    expect(changed.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga.png'))).toBe(true);
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(false);

    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga.png'))).toBe(false);
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(true);
    expect(await git(repo.draftDir, ['diff', '--name-only', 'main', 'HEAD'])).toBe('');
    expect(await readdir(join(repo.draftDir, 'media'))).not.toContain('kiga.png');
  });

  it('fails without a commit when a live media file cannot be read', async () => {
    const { ctx, repo, pocDir, contentDir } = await createTestPoc();
    await copyFile(join(contentDir, 'media/sprungwurf.webp'), join(contentDir, 'media/kiga.webp'));
    await writeFile(
      join(contentDir, 'teams/kiga.yaml'),
      (await readFile(join(contentDir, 'teams/kiga.yaml'), 'utf8')).replace(
        /photo:[\s\S]*?(?=\n\w|$)/,
        'photo:\n  file: media/kiga.webp\n  alt: Team',
      ),
    );
    await git(contentDir, ['add', '-A']);
    await git(contentDir, ['commit', '-q', '-m', 'Foto', '--author', 'V <v@localhost>']);
    const png = await receiveUpload(ctx, pocDir, 'png');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId: png, alt: 'Neu' } });
    const head = await git(repo.draftDir, ['rev-parse', 'HEAD']);
    const realSnapshot = ctx.backend.snapshot.bind(ctx.backend);
    ctx.backend.snapshot = async (branch) => {
      const snapshot = await realSnapshot(branch);
      return branch === 'main' && snapshot
        ? { ...snapshot, readBytes: async () => undefined }
        : snapshot;
    };
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('Speichern fehlgeschlagen. Es wurde nichts geändert.');
    expect(await git(repo.draftDir, ['rev-parse', 'HEAD'])).toBe(head);
  });

  it('does not touch media of another entry whose id starts with the same words', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const data =
      (await readEntry(directorySource(await repo.ensureDraft()), 'teams', 'kiga'))?.data ?? {};
    const upload = await receiveUpload(ctx, pocDir, 'webp');
    const created = await saveTeam(ctx, {
      ...data,
      id: 'kiga-extra',
      name: 'Kiga Extra',
      photo: { uploadId: upload, alt: 'Team' },
    });
    expect(created.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga-extra.webp'))).toBe(true);
    await saveTeam(ctx, { id: 'kiga', league: 'Kreisliga' });
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga-extra.webp'))).toBe(true);
    expect(await readEntry(directorySource(repo.draftDir), 'teams', 'kiga-extra')).toBeDefined();
  });

  it('refuses when nothing differs from live', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveTeam(ctx, { id: 'damen-1', league: 'Oberliga' });
    const before = await repo.head();
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('keine Änderung');
    expect(await repo.head()).toBe(before);
  });

  it('refuses without a draft, for unknown or invalid ids', async () => {
    const { ctx } = await createTestPoc();
    expect((await discardEntry(ctx, { collection: 'teams', id: 'kiga' })).isError).toBe(true);
    await saveTeam(ctx, { id: 'damen-1', league: 'Oberliga' });
    expect((await discardEntry(ctx, { collection: 'teams', id: '../x' })).isError).toBe(true);
    const unknown = await discardEntry(ctx, { collection: 'teams', id: 'gibt-es-nicht' });
    expect(unknown.isError).toBe(true);
  });

  it('restores a renamed entry by its old id and says the rename stays', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, { id: 'sporthalle-beispiel', name: 'Sporthalle Biefang' });
    await renameContent(ctx, { collection: 'venues', id: 'sporthalle-beispiel' });
    expect(
      await readEntry(directorySource(repo.draftDir), 'venues', 'sporthalle-beispiel'),
    ).toBeUndefined();
    const result = await discardEntry(ctx, { collection: 'venues', id: 'sporthalle-beispiel' });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('umbenannt');
    expect(text(result)).toContain('nicht automatisch');
    expect(
      await readEntry(directorySource(repo.draftDir), 'venues', 'sporthalle-beispiel'),
    ).toBeDefined();
  });

  it('keeps the draft untouched when the result would not validate', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'neue-halle',
      name: 'Neue Halle',
      kind: 'hall',
      street: 'Weg 1',
      postalCode: '12345',
      city: 'Biefang',
    });
    await saveEvent(ctx, {
      title: 'Fest',
      start: '2026-12-19',
      end: '2026-12-19',
      venue: 'neue-halle',
    });
    const before = await repo.head();
    const result = await discardEntry(ctx, { collection: 'venues', id: 'neue-halle' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Verweis ins Leere');
    expect(await repo.head()).toBe(before);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(await readEntry(directorySource(repo.draftDir), 'venues', 'neue-halle')).toBeDefined();
  });

  it('points to rename_content when a rename in the draft makes the restore invalid', async () => {
    const { ctx } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'neue-halle',
      name: 'Neue Halle',
      kind: 'hall',
      street: 'Weg 1',
      postalCode: '12345',
      city: 'Biefang',
    });
    await saveEvent(ctx, {
      title: 'Fest',
      start: '2026-12-19',
      end: '2026-12-19',
      venue: 'neue-halle',
    });
    await renameContent(ctx, { collection: 'venues', id: 'neue-halle', newId: 'halle-neu' });
    const venue = await discardEntry(ctx, { collection: 'venues', id: 'halle-neu' });
    expect(venue.isError).toBe(true);
    expect(text(venue)).toContain('Verweis ins Leere');
    expect(text(venue)).toContain(
      'Diese Änderung hängt mit einer Umbenennung zusammen. Drehe die Umbenennung mit rename_content zurück oder verwirf den ganzen Entwurf mit discard_draft.',
    );
  });

  it('does not mention renames when a plain restore fails validation', async () => {
    const { ctx } = await createTestPoc();
    await saveVenue(ctx, {
      id: 'neue-halle',
      name: 'Neue Halle',
      kind: 'hall',
      street: 'Weg 1',
      postalCode: '12345',
      city: 'Biefang',
    });
    await saveEvent(ctx, {
      title: 'Fest',
      start: '2026-12-19',
      end: '2026-12-19',
      venue: 'neue-halle',
    });
    const result = await discardEntry(ctx, { collection: 'venues', id: 'neue-halle' });
    expect(text(result)).not.toContain('Umbenennung');
  });
});
