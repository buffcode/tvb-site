import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/github/client.ts';
import { resultText as text } from '../src/result.ts';
import { discardDraft, getPreview, publishDraft } from '../src/tools/draft.ts';
import { getHistory, revertChange } from '../src/tools/history.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { saveTeam } from '../src/tools/save-team.ts';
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
});
