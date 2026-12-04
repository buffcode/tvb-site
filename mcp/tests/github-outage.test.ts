import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../src/build-server.ts';
import { ContentRepo } from '../src/content-repo.ts';
import type { ToolContext } from '../src/context.ts';
import {
  GITHUB_OUTAGE,
  GITHUB_RATE_LIMITED,
  GitHubClient,
  type FetchLike,
} from '../src/github/client.ts';
import { gitBlobSha } from '../src/github/tree-index.ts';
import { GitHubBackend } from '../src/github-backend.ts';
import { resultText as text } from '../src/result.ts';
import { revertChange } from '../src/tools/history.ts';
import { saveHome } from '../src/tools/home.ts';
import { saveNavigation } from '../src/tools/navigation.ts';
import { saveRedirect } from '../src/tools/redirects.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { createTestGitHub } from './helpers.ts';

const BRANCH = 'draft/erika-muster';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  vi.restoreAllMocks();
});

/** A GitHub test setup whose draft holds `home.yaml`, `navigation.yaml` and `redirects.yaml`. */
async function setupWithRootFiles() {
  const github = await createTestGitHub();
  closers.push(github.close);
  const saved = [
    await saveRedirect(github.scopedCtx(), { from: '/alt/', to: '/geschichte/' }),
    await saveNavigation(github.scopedCtx(), {
      main: [{ label: 'Termine', target: 'area:termine' }],
    }),
    await saveHome(github.scopedCtx(), { sections: [{ type: 'hero', title: 'Willkommen' }] }),
  ];
  for (const result of saved) expect(result.isError).toBeUndefined();
  return github;
}

/**
 * A tool context on a fresh backend (empty caches) over the same fake, whose blob reads of
 * `file` in the draft fail with `answer` on every attempt.
 */
async function contextFailingOn(
  github: Awaited<ReturnType<typeof createTestGitHub>>,
  file: string,
  answer: () => Response,
): Promise<ToolContext> {
  const draft = (await github.backend.snapshot(BRANCH))!;
  const content = (await draft.readText(file))!;
  const sha = await gitBlobSha(new TextEncoder().encode(content));
  const fetch: FetchLike = (request) =>
    request.method === 'GET' && new URL(request.url).pathname.endsWith(`/git/blobs/${sha}`)
      ? Promise.resolve(answer())
      : github.fake.fetch(request);
  const client = new GitHubClient({ repo: github.fake.repo, token: async () => 't', fetch });
  const backend = new GitHubBackend({ client });
  return {
    ...github.ctx,
    backend,
    repo: new ContentRepo(backend, github.ctx.config.editor),
  };
}

/** Calls one tool through the MCP server, as a client would. */
async function callTool(ctx: ToolContext, name: string, args: Record<string, unknown> = {}) {
  const server = buildServer(ctx, 'Anleitung für den Test');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientTransport);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await client.close();
  }
}

const badGateway = () => new Response(JSON.stringify({ message: 'Bad Gateway' }), { status: 502 });
const tooMany = () => new Response(JSON.stringify({ message: 'Slow down' }), { status: 429 });

describe('a GitHub outage while reading the content root', () => {
  it.each([
    ['home.yaml', '5xx', badGateway, GITHUB_OUTAGE],
    ['navigation.yaml', '5xx', badGateway, GITHUB_OUTAGE],
    ['redirects.yaml', '5xx', badGateway, GITHUB_OUTAGE],
    ['home.yaml', '429', tooMany, GITHUB_RATE_LIMITED],
    ['navigation.yaml', '429', tooMany, GITHUB_RATE_LIMITED],
    ['redirects.yaml', '429', tooMany, GITHUB_RATE_LIMITED],
  ])('%s (%s): a save answers the German outage text', async (file, _kind, answer, expected) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const github = await setupWithRootFiles();
    const ctx = await contextFailingOn(github, file, answer);
    const before = await github.backend.head(BRANCH);
    const result = await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(expected);
    expect(await github.backend.head(BRANCH)).toBe(before);
  });

  it.each([
    ['home.yaml', 'get_home', badGateway, GITHUB_OUTAGE],
    ['navigation.yaml', 'get_navigation', badGateway, GITHUB_OUTAGE],
    ['home.yaml', 'get_home', tooMany, GITHUB_RATE_LIMITED],
    ['navigation.yaml', 'get_navigation', tooMany, GITHUB_RATE_LIMITED],
  ])('%s: %s answers the German outage text', async (file, tool, answer, expected) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const github = await setupWithRootFiles();
    const ctx = await contextFailingOn(github, file, answer);
    const result = await callTool(ctx, tool);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: expected }]);
  });
});

describe('a GitHub outage during get_content', () => {
  it.each([
    ['5xx', badGateway, GITHUB_OUTAGE],
    ['429', tooMany, GITHUB_RATE_LIMITED],
  ])(
    '(%s) answers the outage text, never that the entry does not exist',
    async (_kind, answer, expected) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const github = await setupWithRootFiles();
      const pages = (await (await github.backend.snapshot(BRANCH))!.list('pages')) ?? [];
      const page = pages.find((entry) => entry.kind === 'file')!.name.replace(/\.md$/, '');
      const failing = await contextFailingOn(github, `pages/${page}.md`, answer);
      const result = await callTool(failing, 'get_content', { collection: 'pages', id: page });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: expected }]);
    },
  );
});

describe('a GitHub outage during revert_change', () => {
  it('answers the German outage text, not the generic revert failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const github = await createTestGitHub();
    closers.push(github.close);
    const main = (await github.backend.head('main'))!;
    let failing = false;
    const fetch: FetchLike = (request) => {
      const url = new URL(request.url);
      // The files of a commit (changesOf) fail; finding the commit itself still works.
      if (
        failing &&
        /\/commits\/[0-9a-f]{40}$/.test(url.pathname) &&
        url.searchParams.has('page')
      ) {
        return Promise.resolve(badGateway());
      }
      return github.fake.fetch(request);
    };
    const client = new GitHubClient({ repo: github.fake.repo, token: async () => 't', fetch });
    const backend = new GitHubBackend({ client });
    const ctx: ToolContext = {
      ...github.ctx,
      backend,
      repo: new ContentRepo(backend, github.ctx.config.editor),
    };
    failing = true;
    const result = await revertChange(ctx, { commit: main.slice(0, 7) });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(GITHUB_OUTAGE);
  });
});
