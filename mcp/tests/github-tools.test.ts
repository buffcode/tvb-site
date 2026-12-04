import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadContent } from '@tvb/schema';
import { buildServer } from '../src/build-server.ts';
import { readEntry, readRedirects } from '../src/content-files.ts';
import type { FetchLike } from '../src/github/client.ts';
import { resultText as text } from '../src/result.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { discardEntry } from '../src/tools/discard-entry.ts';
import { discardDraft, getPreview, publishDraft } from '../src/tools/draft.ts';
import { getHistory, revertChange } from '../src/tools/history.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { createTestGitHub } from './helpers.ts';

const BRANCH = 'draft/erika-muster';
const OUTAGE = 'GitHub ist gerade nicht erreichbar. Bitte in einer Minute erneut versuchen.';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** A GitHub test setup that is closed after the test; records every request's method and path. */
async function setup(wrap?: (fetch: FetchLike) => FetchLike) {
  const requests: string[] = [];
  const github = await createTestGitHub({
    wrap: (fetch) => {
      const inner = wrap ? wrap(fetch) : fetch;
      return (request) => {
        requests.push(`${request.method} ${new URL(request.url).pathname}`);
        return inner(request);
      };
    },
  });
  closers.push(github.close);
  return { ...github, requests };
}

/** Today in Berlin as `TT.MM.JJJJ`, the date format of get_history. */
function berlinDate(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year}`;
}

describe('tools on the GitHub backend', () => {
  it('saves, previews, publishes, shows history, reverts and discards', async () => {
    const { backend, fake, scopedCtx } = await setup();
    const main = (await backend.head('main'))!;

    const saved = await saveNews(scopedCtx(), {
      title: 'Neu',
      date: '2026-12-01',
      text: 'Text',
    });
    expect(text(saved)).toContain('Im Entwurf gespeichert (2026-12-01-neu)');
    const head = (await backend.head(BRANCH))!;
    expect(head).not.toBe(main);
    const [file] = await backend.diff('main', BRANCH);
    expect(file).toMatchObject({ status: 'A' });
    const newsPath = file!.path;

    const building = text(await getPreview(scopedCtx()));
    expect(building).toContain('wird gebaut');
    expect(building).toContain('- neu: Nachricht „Neu“ (2026-12-01-neu)');
    expect(building).not.toContain('Übertragung zu GitHub');
    expect((await publishDraft(scopedCtx())).isError).toBe(true);

    fake.setCheckRun(head, { status: 'completed', conclusion: 'success' });
    expect(text(await getPreview(scopedCtx()))).toContain('Vorschau ist aktuell');
    const published = await publishDraft(scopedCtx());
    expect(text(published)).toMatch(/^Veröffentlicht/);
    expect(await backend.head('main')).toBe(head);

    const history = text(await getHistory(scopedCtx(), {}));
    const line = history.split('\n').find((l) => l.includes(head.slice(0, 7)));
    expect(line).toContain(berlinDate());
    expect(line).toContain('Erika Muster');

    const reverted = await revertChange(scopedCtx(), { commit: head.slice(0, 7) });
    expect(text(reverted)).toContain('im Entwurf zurückgenommen');
    const revertHead = (await backend.head(BRANCH))!;
    expect(revertHead).not.toBe(head);
    expect(await (await backend.snapshot(BRANCH))!.readText(newsPath)).toBeUndefined();
    expect(await (await backend.snapshot('main'))!.readText(newsPath)).toBeDefined();
    expect(await backend.diff('main', BRANCH)).toEqual([{ status: 'D', path: newsPath }]);

    expect(text(await discardDraft(scopedCtx()))).toContain('Entwurf verworfen');
    expect(await backend.head(BRANCH)).toBe(head);
    expect(await backend.diff('main', BRANCH)).toEqual([]);
  });

  it('renames, archives with the redirects of former ids and restores', async () => {
    const { backend, scopedCtx } = await setup();
    const draft = async () => (await backend.snapshot(BRANCH))!;

    const renamed = await renameContent(scopedCtx(), {
      collection: 'teams',
      id: 'kiga',
      newId: 'minis',
    });
    expect(renamed.isError).toBeUndefined();
    expect(await readEntry(await draft(), 'teams', 'kiga')).toBeUndefined();
    expect(await readEntry(await draft(), 'teams', 'minis')).toBeDefined();
    expect(await backend.formerPaths(BRANCH, 'teams/minis.yaml')).toEqual([
      'teams/minis.yaml',
      'teams/kiga.yaml',
    ]);

    expect(
      (await archiveContent(scopedCtx(), { collection: 'teams', id: 'minis' })).isError,
    ).toBeUndefined();
    expect(await readRedirects(await draft())).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/' },
      { from: '/mannschaften/minis/', to: '/mannschaften/' },
    ]);
    const restored = await archiveContent(scopedCtx(), {
      collection: 'teams',
      id: 'minis',
      archived: false,
    });
    expect(restored.isError).toBeUndefined();
    expect(await readRedirects(await draft())).toEqual([
      { from: '/mannschaften/kiga/', to: '/mannschaften/minis/' },
    ]);
    expect((await loadContent(await draft())).ok).toBe(true);
  });

  it('discards the draft changes of single entries, also of a renamed one', async () => {
    const { backend, scopedCtx } = await setup();
    const draft = async () => (await backend.snapshot(BRANCH))!;
    const live = (await backend.snapshot('main'))!;
    await saveTeam(scopedCtx(), { id: 'damen-1', league: 'Oberliga' });
    await saveTeam(scopedCtx(), { id: 'kiga', league: 'Kreisliga' });
    const result = await discardEntry(scopedCtx(), { collection: 'teams', id: 'damen-1' });
    expect(result.isError).toBeUndefined();
    expect(await (await draft()).readText('teams/damen-1.yaml')).toBe(
      await live.readText('teams/damen-1.yaml'),
    );
    expect((await readEntry(await draft(), 'teams', 'kiga'))?.data.league).toBe('Kreisliga');
    expect(await backend.diff('main', BRANCH)).toEqual([{ status: 'M', path: 'teams/kiga.yaml' }]);

    await saveVenue(scopedCtx(), { id: 'sporthalle-beispiel', name: 'Sporthalle Biefang' });
    await renameContent(scopedCtx(), { collection: 'venues', id: 'sporthalle-beispiel' });
    expect(await readEntry(await draft(), 'venues', 'sporthalle-beispiel')).toBeUndefined();
    const renamed = await discardEntry(scopedCtx(), {
      collection: 'venues',
      id: 'sporthalle-beispiel',
    });
    expect(renamed.isError).toBeUndefined();
    expect(text(renamed)).toContain('umbenannt');
    expect(await readEntry(await draft(), 'venues', 'sporthalle-beispiel')).toBeDefined();
  });

  it('reverts a live commit that changed more than 300 files', async () => {
    const { backend, scopedCtx } = await setup();
    await backend.createBranch(BRANCH, 'main');
    const main = (await backend.head('main'))!;
    const paths = Array.from(
      { length: 301 },
      (_, i) => `media/viele/f${String(i).padStart(3, '0')}.txt`,
    );
    const head = await backend.commit({
      branch: BRANCH,
      expectedParent: main,
      author: { name: 'Erika Muster', email: 'erika@example.org' },
      message: 'Viele Dateien',
      writes: paths.map((path, i) => ({ path, content: `${i}\n` })),
      deletes: [],
    });
    await backend.merge(BRANCH, head, 'main');
    const result = await revertChange(scopedCtx(), { commit: head.slice(0, 8) });
    expect(text(result)).toContain('im Entwurf zurückgenommen');
    const draft = (await backend.snapshot(BRANCH))!;
    expect(await draft.list('media/viele')).toBeUndefined();
    // A compare of 301 files is refused (GitHub cuts it at 300); the commit's own files are paged.
    await expect(backend.diff('main', BRANCH)).rejects.toThrow();
    const changes = await backend.changesOf((await backend.head(BRANCH))!);
    expect(changes).toHaveLength(301);
    expect(changes.every((change) => change.after === undefined)).toBe(true);
  });

  it('refuses invalid input without sending a single write', async () => {
    const { scopedCtx, requests } = await setup();
    await saveNews(scopedCtx(), { title: 'Neu', date: '2026-12-01', text: 'Text' });
    const before = requests.length;
    const result = await saveTeam(scopedCtx(), { id: 'herren-9', name: 'Herren 9' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Nicht gespeichert. Bitte korrigieren:');
    const sent = requests.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((request) => !request.startsWith('GET '))).toEqual([]);
  });

  it('answers with the German outage text when GitHub cannot be reached', async () => {
    const { scopedCtx } = await setup(() => async () => {
      throw new TypeError('fetch failed');
    });
    const result = await saveNews(scopedCtx(), { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(OUTAGE);
  });

  it('answers a read tool with the German outage text and logs the diagnostics', async () => {
    const { ctx } = await setup(() => async () => {
      throw new TypeError('fetch failed');
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const server = buildServer(ctx, 'Anleitung für den Test');
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      const client = new Client({ name: 'test', version: '0' });
      await client.connect(clientTransport);
      const result = await client.callTool({
        name: 'list_content',
        arguments: { collection: 'news' },
      });
      await client.close();
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: OUTAGE }]);
      const line = logged.mock.calls.map((call) => String(call[0])).join('\n');
      expect(line).toContain('"reason":"network"');
      expect(line).toContain('"errorName":"TypeError"');
    } finally {
      logged.mockRestore();
    }
  });
});
