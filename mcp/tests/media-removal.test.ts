import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContent, directorySource } from '@tvb/schema';
import { readEntry, readRootFile } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { createServer } from '../src/server.ts';
import { discardEntry } from '../src/tools/discard-entry.ts';
import { saveHome } from '../src/tools/home.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePerson } from '../src/tools/save-person.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const text = resultText;
type Ctx = Parameters<typeof requestUpload>[0];

async function receiveUpload(ctx: Ctx, pocDir: string, ext = 'webp') {
  const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'bild');
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

describe('removing a photo with null', () => {
  it('removes the photo of a team and deletes its file in the same commit', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir);
    await saveTeam(ctx, { id: 'damen-1', photo: { uploadId, alt: 'Team' } });
    expect(await exists(join(repo.draftDir, 'media/damen-1.webp'))).toBe(true);
    const result = await saveTeam(ctx, { id: 'damen-1', photo: null });
    expect(result.isError).toBeUndefined();
    expect(
      (await readEntry(directorySource(repo.draftDir), 'teams', 'damen-1'))?.data.photo,
    ).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/damen-1.webp'))).toBe(false);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(await git(repo.draftDir, ['show', '--name-only', '--format=', 'HEAD'])).toBe(
      'media/damen-1.webp\nteams/damen-1.yaml',
    );
  });

  it('keeps the file when another entry still uses it', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveTeam(ctx, { id: 'kiga', photo: null });
    expect(result.isError).toBeUndefined();
    expect(
      (await readEntry(directorySource(repo.draftDir), 'teams', 'kiga'))?.data.photo,
    ).toBeUndefined();
    const shared = (await readEntry(directorySource(repo.draftDir), 'teams', 'wd-jugend'))?.data
      .photo as {
      file: string;
    };
    expect(await exists(join(repo.draftDir, shared.file))).toBe(true);
    expect((await loadContent(repo.draftDir)).ok).toBe(true);
  });

  it('removes the photo of a person and the image of a post', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const photo = await receiveUpload(ctx, pocDir);
    await savePerson(ctx, { id: 'max-mustermann', photo: { uploadId: photo, alt: 'Max' } });
    expect(await exists(join(repo.draftDir, 'media/max-mustermann.webp'))).toBe(true);
    await savePerson(ctx, { id: 'max-mustermann', photo: null });
    expect(
      (await readEntry(directorySource(repo.draftDir), 'people', 'max-mustermann'))?.data.photo,
    ).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/max-mustermann.webp'))).toBe(false);

    const image = await receiveUpload(ctx, pocDir);
    await saveNews(ctx, {
      title: 'Mit Bild',
      date: '2026-12-01',
      text: 'Text',
      image: { uploadId: image, alt: 'Bild' },
    });
    const id = '2026-12-01-mit-bild';
    await saveNews(ctx, { id, image: null });
    expect(
      (await readEntry(directorySource(repo.draftDir), 'news', id))?.data.image,
    ).toBeUndefined();
    expect(await exists(join(repo.draftDir, `media/${id}.webp`))).toBe(false);
  });

  it('answers normally when the entry has no photo', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await savePerson(ctx, { id: 'max-mustermann', photo: null });
    expect(result.isError).toBeUndefined();
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('discard_entry brings back a live photo removed with null', async () => {
    const { ctx, repo, contentDir } = await createTestPoc();
    await saveTeam(ctx, { id: 'kiga', photo: null });
    await saveTeam(ctx, { id: 'wd-jugend', photo: null });
    const file = 'media/bunte-baelle.webp';
    expect(await exists(join(repo.draftDir, file))).toBe(false);
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, file))).toBe(true);
    expect(await readFile(join(repo.draftDir, 'teams/kiga.yaml'), 'utf8')).toBe(
      await readFile(join(contentDir, 'teams/kiga.yaml'), 'utf8'),
    );
  });

  it('is accepted by the tool input of save_person, save_team, save_news and save_home', async () => {
    const poc = await createTestPoc();
    const server = await createServer(poc.config);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientTransport);
    for (const [name, args] of [
      ['save_person', { id: 'max-mustermann', photo: null }],
      ['save_team', { id: 'kiga', photo: null }],
      ['save_news', { id: '2026-11-01-saisonstart', image: null }],
      ['save_home', { sections: [{ type: 'hero', title: 'Hallo', image: null }] }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy();
    }
    await client.close();
  });
});

const textImage = (image: Record<string, unknown>) => ({
  type: 'text-image',
  title: 'Wer wir sind',
  text: 'Ein Verein.',
  image,
  imagePosition: 'left',
});

describe('save_home images', () => {
  it('deletes a replaced section image that nothing else uses', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const first = await receiveUpload(ctx, pocDir);
    await saveHome(ctx, { sections: [textImage({ uploadId: first, alt: 'Eins' })] });
    const old = (
      (await readRootFile(directorySource(repo.draftDir), 'home.yaml')) as {
        sections: { image: { file: string } }[];
      }
    ).sections[0]!.image.file;
    expect(await exists(join(repo.draftDir, old))).toBe(true);
    const second = await receiveUpload(ctx, pocDir);
    const result = await saveHome(ctx, {
      sections: [textImage({ uploadId: second, alt: 'Zwei' })],
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect(await exists(join(repo.draftDir, old))).toBe(false);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    expect(
      await git(repo.draftDir, ['show', '--no-renames', '--name-only', '--format=', 'HEAD']),
    ).toContain(old);
  });

  it('deletes the image of a dropped section and removes a hero image with null', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const upload = await receiveUpload(ctx, pocDir);
    const heroUpload = await receiveUpload(ctx, pocDir);
    await saveHome(ctx, {
      sections: [
        { type: 'hero', title: 'Hallo', image: { uploadId: heroUpload, alt: 'Halle' } },
        textImage({ uploadId: upload, alt: 'Eins' }),
      ],
    });
    const stored = (await readRootFile(directorySource(repo.draftDir), 'home.yaml')) as {
      sections: { image: { file: string } }[];
    };
    const [heroFile, sectionFile] = stored.sections.map((section) => section.image.file);
    const result = await saveHome(ctx, {
      sections: [{ type: 'hero', title: 'Hallo', image: null }],
    });
    expect(result.isError).toBeUndefined();
    const after = (await readRootFile(directorySource(repo.draftDir), 'home.yaml')) as {
      sections: Record<string, unknown>[];
    };
    expect(after.sections[0]).not.toHaveProperty('image');
    expect(await exists(join(repo.draftDir, heroFile!))).toBe(false);
    expect(await exists(join(repo.draftDir, sectionFile!))).toBe(false);
  });

  it('brings back a live file the draft deleted when the old structure is sent again', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const old = [textImage({ file: 'media/zweikampf.webp', alt: 'Zweikampf' })];
    expect((await saveHome(ctx, { sections: old })).isError).toBeUndefined();
    const upload = await receiveUpload(ctx, pocDir);
    await saveHome(ctx, { sections: [textImage({ uploadId: upload, alt: 'Neu' })] });
    expect(await exists(join(repo.draftDir, 'media/zweikampf.webp'))).toBe(false);
    const undo = await saveHome(ctx, { sections: old });
    expect(undo.isError, text(undo)).toBeUndefined();
    expect(await readFile(join(repo.draftDir, 'media/zweikampf.webp'))).toEqual(
      await readFile(join(repo.contentDir, 'media/zweikampf.webp')),
    );
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('still refuses a file that exists neither in the draft nor live', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveHome(ctx, {
      sections: [textImage({ file: 'media/gibt-es-nicht.webp', alt: 'Nichts' })],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Verweis ins Leere');
  });

  it('keeps a dropped image that an entry still uses', async () => {
    const { ctx, repo } = await createTestPoc();
    const shared = (await readEntry(directorySource(repo.contentDir), 'teams', 'kiga'))?.data
      .photo as {
      file: string;
    };
    await saveHome(ctx, { sections: [textImage({ file: shared.file, alt: 'Bälle' })] });
    await saveHome(ctx, { sections: [{ type: 'teams', group: 'all' }] });
    expect(await exists(join(repo.draftDir, shared.file))).toBe(true);
  });
});

describe('discard_entry decides media by references', () => {
  it('removes a draft upload the entry referenced only in an earlier draft version', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir);
    await saveTeam(ctx, { id: 'kiga', photo: { uploadId, alt: 'Neu' } });
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(true);
    await saveTeam(ctx, { id: 'kiga', photo: { file: 'media/sprungwurf.webp', alt: 'Wurf' } });
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(false);
    expect(await git(repo.draftDir, ['diff', '--name-only', 'main', 'HEAD'])).toBe('');
  });

  it('leaves the media of an entry with the same id in another collection alone', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir);
    const person = await savePerson(ctx, { name: 'Kiga', photo: { uploadId, alt: 'Kiga' } });
    expect(person.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(true);
    await saveTeam(ctx, { id: 'kiga', league: 'Kreisliga' });
    const result = await discardEntry(ctx, { collection: 'teams', id: 'kiga' });
    expect(result.isError).toBeUndefined();
    expect(await exists(join(repo.draftDir, 'media/kiga.webp'))).toBe(true);
    expect((await readEntry(directorySource(repo.draftDir), 'people', 'kiga'))?.data.photo).toEqual(
      {
        file: 'media/kiga.webp',
        alt: 'Kiga',
      },
    );
  });
});
