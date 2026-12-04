import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import {
  RollbackFailedError,
  BackendUnavailableError,
  StaleBranchError,
  type CommitInput,
} from '../src/backend.ts';
import { draftSnapshot } from '../src/context.ts';
import { saveEntry } from '../src/save-entry.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const news = { title: 'Saisonfinale', date: '2026-12-01' };
const newTeam = {
  id: 'herren-9',
  name: 'Herren 9',
  gender: 'male' as const,
  ageClass: 'senior' as const,
  season: '2025/26',
  matchMode: 'none' as const,
};

describe('saveEntry', () => {
  it('commits a valid entry to the draft and points to the preview', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: '2026-12-01-saisonfinale',
      entry: { data: news, body: 'Ein **toller** Abend.' },
      label: news.title,
    });
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain('http://127.0.0.1:4411/');
    expect(await repo.changes()).toEqual(['Nachricht: Saisonfinale (2026-12-01-saisonfinale)']);
  });

  it('rejects invalid content, leaves no commit and no file, and lists the issues', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'kaputt',
      entry: { data: { title: 'X', date: '1.12.2026' }, body: '<script>x</script>' },
      label: 'X',
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('news/kaputt.md');
    expect(await repo.changes()).toEqual([]);
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('removes extra files again when the entry is invalid', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const content = new TextEncoder().encode('RIFF0000WEBP');
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'kaputt-mit-bild',
      entry: { data: { title: 'X', date: '1.12.2026' }, body: 'Text' },
      extraFiles: [{ path: 'media/kaputt-mit-bild.webp', content }],
      label: 'X',
    });
    expect(result.isError).toBe(true);
    await expect(readFile(join(draftDir, 'media/kaputt-mit-bild.webp'))).rejects.toThrow();
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('copies extra files into the draft and commits them with the entry', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const content = new TextEncoder().encode('RIFF0000WEBP');
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'mit-bild',
      entry: {
        data: { ...news, image: { file: 'media/mit-bild.webp', alt: 'Ein Ball' } },
        body: 'Text',
      },
      extraFiles: [{ path: 'media/mit-bild.webp', content }],
      label: news.title,
    });
    expect(result.isError).toBeUndefined();
    expect(await readFile(join(draftDir, 'media/mit-bild.webp'), 'utf8')).toBe('RIFF0000WEBP');
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('reports an unchanged entry without committing', async () => {
    const { ctx, repo } = await createTestPoc();
    const request = {
      collection: 'news' as const,
      id: 'gleich',
      entry: { data: news, body: 'Text' },
      label: 'x',
    };
    await saveEntry(ctx, request);
    const again = await saveEntry(ctx, request);
    expect(resultText(again)).toContain('Keine Änderung');
    expect(await repo.changes()).toHaveLength(1);
  });

  it('reports a failed commit and leaves the draft as it was', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    ctx.backend.commit = () => Promise.reject(new Error('commit kaputt'));
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: '2026-12-01-x',
      entry: { data: news, body: 'Text' },
      label: news.title,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe('Speichern fehlgeschlagen. Es wurde nichts geändert.');
    expect(await repo.changes()).toEqual([]);
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('retries once when the draft moved between reading and committing', async () => {
    const { ctx } = await createTestPoc();
    const realCommit = ctx.backend.commit.bind(ctx.backend);
    let calls = 0;
    ctx.backend.commit = async (input) => {
      calls += 1;
      if (calls === 1) throw new StaleBranchError();
      return realCommit(input);
    };
    const result = await saveTeam(ctx, newTeam);
    expect(result.isError, resultText(result)).toBeUndefined();
    expect(calls).toBe(2);
  });

  it('answers in German when the draft keeps moving', async () => {
    const { ctx } = await createTestPoc();
    ctx.backend.commit = async () => {
      throw new StaleBranchError();
    };
    const result = await saveTeam(ctx, newTeam);
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe('Der Entwurf wurde gerade geändert, bitte noch einmal.');
  });
  it('answers with the German message of a backend outage', async () => {
    const { ctx } = await createTestPoc();
    ctx.backend.commit = () =>
      Promise.reject(new BackendUnavailableError('GitHub ist gerade nicht erreichbar.'));
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: '2026-12-01-x',
      entry: { data: news, body: 'Text' },
      label: news.title,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe('GitHub ist gerade nicht erreichbar.');
  });

  it('tells the editor to discard when the rollback of a failed commit fails too', async () => {
    const { ctx } = await createTestPoc();
    ctx.backend.commit = () =>
      Promise.reject(new RollbackFailedError('commit kaputt', { cause: new Error('x') }));
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: '2026-12-01-x',
      entry: { data: news, body: 'Text' },
      label: news.title,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe(
      'Speichern fehlgeschlagen. Der Entwurf konnte nicht vollständig zurückgesetzt werden; bitte discard_draft aufrufen.',
    );
  });

  it('does not retry when the draft moved on a file this save touches', async () => {
    const { ctx, repo } = await createTestPoc();
    const realCommit = ctx.backend.commit.bind(ctx.backend);
    let calls = 0;
    ctx.backend.commit = async (input: CommitInput) => {
      calls += 1;
      if (calls === 1) {
        // Someone else saves the same team first.
        await realCommit({
          ...input,
          message: 'nebenbei',
          writes: [{ path: 'teams/herren-9.yaml', content: 'name: Fremd\n' }],
          deletes: [],
        });
      }
      return realCommit(input);
    };
    const result = await saveTeam(ctx, newTeam);
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe('Der Entwurf wurde gerade geändert, bitte noch einmal.');
    expect(calls).toBe(1);
    expect(await repo.changes()).toEqual(['nebenbei']);
  });

  it('retries when the draft moved only on other files', async () => {
    const { ctx, repo } = await createTestPoc();
    const realCommit = ctx.backend.commit.bind(ctx.backend);
    const damen = await (await draftSnapshot(ctx)).readText('teams/damen-1.yaml');
    let calls = 0;
    ctx.backend.commit = async (input: CommitInput) => {
      calls += 1;
      if (calls === 1) {
        await realCommit({
          ...input,
          message: 'nebenbei',
          writes: [{ path: 'teams/damen-1.yaml', content: `${damen}# geändert\n` }],
          deletes: [],
        });
      }
      return realCommit(input);
    };
    const result = await saveTeam(ctx, newTeam);
    expect(result.isError, resultText(result)).toBeUndefined();
    expect(calls).toBe(2);
    expect((await repo.changes()).length).toBe(2);
    expect(await (await draftSnapshot(ctx)).readText('teams/damen-1.yaml')).toBe(
      `${damen}# geändert\n`,
    );
  });
});
