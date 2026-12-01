import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { statusFile, type BuildStatus } from '../src/status.ts';
import { discardDraft, getPreview, publishDraft } from '../src/tools/draft.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { createTestPoc } from './helpers.ts';

const text = (result: { content: { text: string }[] }) => result.content[0]?.text ?? '';

async function setStatus(pocDir: string, status: Partial<BuildStatus>) {
  const path = statusFile(pocDir, 'draft/erika-muster');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ updatedAt: new Date().toISOString(), ...status }));
}

async function withDraft() {
  const poc = await createTestPoc();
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
    expect(ready).toContain('Nachricht: Neu (2026-12-01-neu)');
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
