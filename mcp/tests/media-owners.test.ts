import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContent, directorySource } from '@tvb/schema';
import { readEntry, readRootFile } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { saveHome } from '../src/tools/home.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePerson } from '../src/tools/save-person.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';

const text = resultText;
type Ctx = Parameters<typeof requestUpload>[0];

async function receiveUpload(ctx: Ctx, pocDir: string, ext: string, content = 'neu') {
  const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), content);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

async function snapshot(dir: string) {
  return {
    head: await git(dir, ['rev-parse', 'HEAD']),
    status: await git(dir, ['status', '--porcelain']),
  };
}

describe('media files of other entries', () => {
  it('refuses an upload whose file name is the photo of another entry, without touching it', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const dir = await ctx.repo.ensureDraft();
    const original = await readFile(join(dir, 'media', 'konzentration-wurf.webp'));
    const before = await snapshot(dir);
    const uploadId = await receiveUpload(ctx, pocDir, 'webp');
    const result = await savePerson(ctx, {
      name: 'Konzentration Wurf',
      photo: { uploadId, alt: 'Porträt' },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('media/konzentration-wurf.webp');
    expect(text(result)).toContain('damen-1');
    expect(await readFile(join(dir, 'media', 'konzentration-wurf.webp'))).toEqual(original);
    expect(await snapshot(repo.draftDir)).toEqual(before);
  });

  it('refuses an upload whose other extension would delete a file of another entry', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const dir = await ctx.repo.ensureDraft();
    const before = await snapshot(dir);
    const uploadId = await receiveUpload(ctx, pocDir, 'png');
    const result = await savePerson(ctx, {
      name: 'Konzentration Wurf',
      photo: { uploadId, alt: 'Porträt' },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('media/konzentration-wurf.webp');
    expect(await exists(join(dir, 'media', 'konzentration-wurf.webp'))).toBe(true);
    expect(await snapshot(repo.draftDir)).toEqual(before);
  });

  it('refuses an upload whose file name is an image of the home page', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const homeUpload = await receiveUpload(ctx, pocDir, 'webp');
    const home = await saveHome(ctx, {
      sections: [
        {
          type: 'text-image',
          title: 'Willkommen',
          text: 'Hallo',
          image: { uploadId: homeUpload, alt: 'Halle' },
          imagePosition: 'left',
        },
      ],
    });
    expect(home.isError).toBeUndefined();
    const stored = (await readRootFile(directorySource(repo.draftDir), 'home.yaml')) as {
      sections: { image: { file: string } }[];
    };
    const file = stored.sections[0]!.image.file;
    const stem = /^media\/(.+)\.webp$/.exec(file)?.[1] ?? '';
    const before = await snapshot(repo.draftDir);
    const uploadId = await receiveUpload(ctx, pocDir, 'webp');
    const result = await savePerson(ctx, {
      id: stem,
      name: 'Jemand',
      photo: { uploadId, alt: 'x' },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Startseite');
    expect(await snapshot(repo.draftDir)).toEqual(before);
  });

  it('still replaces the entry’s own photo', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const first = await receiveUpload(ctx, pocDir, 'webp', 'eins');
    expect(
      (await saveTeam(ctx, { id: 'kiga', photo: { uploadId: first, alt: 'a' } })).isError,
    ).toBeUndefined();
    const second = await receiveUpload(ctx, pocDir, 'webp', 'zwei');
    expect(
      (await saveTeam(ctx, { id: 'kiga', photo: { uploadId: second, alt: 'b' } })).isError,
    ).toBeUndefined();
    expect(await readFile(join(repo.draftDir, 'media', 'kiga.webp'), 'utf8')).toBe('zwei');
  });
});

describe('a photo the entry shares with another entry', () => {
  it('is not replaced; the message says the other entry must use another file first', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const first = await receiveUpload(ctx, pocDir, 'webp', 'eins');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId: first, alt: 'Kinder' } });
    await saveNews(ctx, {
      title: 'Kiga-Fest',
      date: '2026-12-02',
      text: 'Schön war es.',
      image: { file: 'media/kiga.webp', alt: 'Kinder' },
    });
    const before = await snapshot(repo.draftDir);
    const second = await receiveUpload(ctx, pocDir, 'webp', 'zwei');
    const result = await saveTeam(ctx, { id: 'kiga', photo: { uploadId: second, alt: 'Neu' } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('auch');
    expect(text(result)).not.toContain('andere ID');
    expect(await readFile(join(repo.draftDir, 'media', 'kiga.webp'), 'utf8')).toBe('eins');
    expect(await snapshot(repo.draftDir)).toEqual(before);
  });
});

describe('rename_content and media files', () => {
  it('fails without a commit when a media file to move cannot be read', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'webp', 'kiga-foto');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId, alt: 'Kinder' } });
    const commits = await git(repo.draftDir, ['rev-list', '--count', 'HEAD']);
    const realSnapshot = ctx.backend.snapshot.bind(ctx.backend);
    ctx.backend.snapshot = async (branch) => {
      const real = await realSnapshot(branch);
      return real && { ...real, readBytes: async () => undefined };
    };
    const result = await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('Speichern fehlgeschlagen. Es wurde nichts geändert.');
    expect(await git(repo.draftDir, ['rev-list', '--count', 'HEAD'])).toBe(commits);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('answers with the failure text instead of throwing when there is no content to read', async () => {
    const { ctx } = await createTestPoc();
    ctx.backend.snapshot = async () => undefined;
    const result = await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('Speichern fehlgeschlagen. Es wurde nichts geändert.');
  });

  it('renames the entry’s own media files and their references in the same commit', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'webp', 'kiga-foto');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId, alt: 'Kinder' } });
    const commits = Number(await git(repo.draftDir, ['rev-list', '--count', 'HEAD']));
    const result = await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    expect(text(result)).toContain('ID geändert');
    const dir = repo.draftDir;
    expect(await exists(join(dir, 'media', 'kiga.webp'))).toBe(false);
    expect(await readFile(join(dir, 'media', 'minis.webp'), 'utf8')).toBe('kiga-foto');
    expect((await readEntry(directorySource(dir), 'teams', 'minis'))?.data.photo).toEqual({
      file: 'media/minis.webp',
      alt: 'Kinder',
    });
    expect((await loadContent(dir)).ok).toBe(true);
    expect(Number(await git(dir, ['rev-list', '--count', 'HEAD']))).toBe(commits + 1);
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
    const moved = await git(dir, ['show', '--name-status', '--format=', 'HEAD']);
    expect(moved).toContain('media/kiga.webp');
    expect(moved).toContain('media/minis.webp');
  });

  it('leaves a media file in place that another entry also uses', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'webp');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId, alt: 'Kinder' } });
    const news = await saveNews(ctx, {
      title: 'Kiga-Fest',
      date: '2026-12-02',
      text: 'Schön war es.',
      image: { file: 'media/kiga.webp', alt: 'Kinder' },
    });
    expect(news.isError).toBeUndefined();
    const result = await renameContent(ctx, { collection: 'teams', id: 'kiga', newId: 'minis' });
    expect(text(result)).toContain('ID geändert');
    const dir = repo.draftDir;
    expect(await exists(join(dir, 'media', 'kiga.webp'))).toBe(true);
    expect(await exists(join(dir, 'media', 'minis.webp'))).toBe(false);
    expect((await readEntry(directorySource(dir), 'teams', 'minis'))?.data.photo).toMatchObject({
      file: 'media/kiga.webp',
    });
    expect((await loadContent(dir)).ok).toBe(true);
  });

  it('refuses a new id whose media file name belongs to another entry', async () => {
    const { ctx, pocDir, repo } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'webp');
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId, alt: 'Kinder' } });
    const before = await snapshot(repo.draftDir);
    const result = await renameContent(ctx, {
      collection: 'teams',
      id: 'kiga',
      newId: 'konzentration-wurf',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('media/konzentration-wurf.webp');
    expect(await snapshot(repo.draftDir)).toEqual(before);
  });
});
