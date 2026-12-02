import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { buildInstructions } from '../src/instructions.ts';
import { createServer } from '../src/server.ts';
import { createTestPoc, TEMPLATE_DIR } from './helpers.ts';

const TOOLS = [
  'archive_content',
  'assign_role',
  'discard_draft',
  'discard_entry',
  'get_content',
  'get_home',
  'get_navigation',
  'get_history',
  'get_preview',
  'list_content',
  'list_drafts',
  'list_redirects',
  'publish_draft',
  'remove_redirect',
  'rename_content',
  'request_upload',
  'save_department',
  'save_document',
  'save_event',
  'save_fees',
  'save_home',
  'save_navigation',
  'save_news',
  'save_page',
  'save_person',
  'save_redirect',
  'save_sponsor',
  'save_team',
  'save_venue',
  'revert_change',
  'view_upload',
];

describe('instructions', () => {
  it('contain the workflow and every editorial rule from AGENTS.md', async () => {
    const instructions = await buildInstructions(TEMPLATE_DIR);
    expect(instructions).toContain('publish_draft');
    for (const name of TOOLS) expect(instructions).toContain(name);
    expect(instructions).toContain('ABGESAGT');
    expect(instructions).toContain('Menü und Startseite');
    expect(instructions).toContain('ganze Struktur');
    expect(instructions).toContain('discard_entry gilt nicht für Menü und Startseite');
    expect(instructions).toContain('nur nach einer dauerhaften Namensänderung');
    expect(instructions).not.toContain('rufe danach rename_content auf');
    expect(instructions).toContain('request_upload, warten, view_upload');
    expect(instructions).toContain('Erfinde nie eine Bildbeschreibung');
    const rules = (await readFile(join(TEMPLATE_DIR, 'AGENTS.md'), 'utf8'))
      .split('\n')
      .filter((line) => /^\d+\. /.test(line));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(instructions).toContain(rule);
  });
});

async function connect() {
  const poc = await createTestPoc();
  const server = await createServer(poc.config);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientTransport);
  return { ...poc, client };
}

describe('MCP server', () => {
  it('lists the tools and saves a post through the protocol', async () => {
    const { config, repo } = await createTestPoc();
    const server = await createServer(config);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientTransport);

    expect(client.getInstructions()).toContain('Minderjährige');
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS.toSorted());
    expect(tools.find((tool) => tool.name === 'publish_draft')?.annotations?.destructiveHint).toBe(
      true,
    );
    const byName = (name: string) => tools.find((tool) => tool.name === name)?.annotations;
    expect(byName('archive_content')?.destructiveHint).toBe(true);
    expect(byName('list_drafts')?.readOnlyHint).toBe(true);
    expect(tools).toHaveLength(31);
    expect(byName('view_upload')?.readOnlyHint).toBe(true);
    expect(byName('discard_entry')?.destructiveHint).toBe(true);
    const rename = tools.find((tool) => tool.name === 'rename_content')?.description ?? '';
    expect(rename).toContain('ABGESAGT');
    expect(rename).toContain('leitet danach auf die neue weiter');
    expect(rename).not.toContain('funktionieren danach nicht mehr');
    const personTool = tools.find((tool) => tool.name === 'save_person');
    const phoneSchema = personTool?.inputSchema.properties?.['phone'] as
      | { description?: string }
      | undefined;
    expect(phoneSchema?.description).toContain('öffentlich');
    expect(phoneSchema?.description).toContain('eigenen Wunsch');
    expect(client.getInstructions()).toContain('Telefonnummer');
    expect(byName('revert_change')?.destructiveHint).toBe(true);
    expect(byName('remove_redirect')?.destructiveHint).toBe(true);
    expect(byName('save_redirect')?.destructiveHint).toBe(false);
    expect(byName('get_history')?.readOnlyHint).toBe(true);
    expect(byName('list_redirects')?.readOnlyHint).toBe(true);
    expect(byName('get_navigation')?.readOnlyHint).toBe(true);
    expect(byName('get_home')?.readOnlyHint).toBe(true);
    expect(byName('save_navigation')?.readOnlyHint).toBe(false);
    expect(byName('save_navigation')?.destructiveHint).toBe(false);
    expect(byName('save_home')?.destructiveHint).toBe(false);

    const result = await client.callTool({
      name: 'save_news',
      arguments: {
        title: 'Über das Protokoll',
        date: '2026-12-01',
        text: 'Hallo',
      },
    });
    expect(result.isError).toBeFalsy();
    expect(await git(repo.draftDir, ['log', '-1', '--format=%an'])).toBe('Erika Muster');
    await client.close();
  });

  it('serializes parallel tool calls so none of them corrupts the worktree', async () => {
    const { client, repo } = await connect();
    const titles = ['Erster', 'Zweiter', 'Dritter'];
    const results = await Promise.all(
      titles.map((title) =>
        client.callTool({
          name: 'save_news',
          arguments: { title, date: '2026-12-01', text: 'Text' },
        }),
      ),
    );
    for (const result of results) expect(result.isError).toBeFalsy();
    expect(await repo.changes()).toHaveLength(3);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
    await client.close();
  });

  it('returns an uploaded photo as image content through the protocol', async () => {
    const { client, pocDir } = await connect();
    const answer = await client.callTool({ name: 'request_upload', arguments: {} });
    const id = /u\/([0-9a-f]{32})/.exec((answer.content as { text: string }[])[0]?.text ?? '')?.[1];
    const recordPath = join(pocDir, 'uploads', `${id}.json`);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
    await writeFile(join(pocDir, 'uploads', `${id}.jpg`), jpeg);
    await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.jpg` }));
    const result = await client.callTool({ name: 'view_upload', arguments: { uploadId: id } });
    expect(result.isError).toBeFalsy();
    expect(result.content).toContainEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: jpeg.toString('base64'),
    });
    await client.close();
  });

  it('reports invalid tool input in German', async () => {
    const { client } = await connect();
    const result = await client.callTool({
      name: 'save_news',
      arguments: { title: 5, date: '2026-12-01', text: 'Text' },
    });
    expect(result.isError).toBe(true);
    const message = (result.content as { text: string }[])[0]?.text ?? '';
    expect(message).not.toMatch(/Invalid input|expected|received/);
    expect(message).toMatch(/Ungültige Eingabe|erwartet/);
    await client.close();
  });

  it('rejects unknown input fields in German and commits nothing', async () => {
    const { client, repo } = await connect();
    const result = await client.callTool({
      name: 'save_news',
      arguments: { title: 'Mit Extra', date: '2026-12-01', text: 'Text', pinned: true },
    });
    expect(result.isError).toBe(true);
    const message = (result.content as { text: string }[])[0]?.text ?? '';
    expect(message).toContain('Unbekanntes Feld „pinned“. Erlaubte Felder: ');
    expect(message).toContain('title');
    expect(await repo.hasDraft()).toBe(false);

    for (const name of ['save_team', 'list_content', 'rename_content', 'list_drafts']) {
      const other = await client.callTool({ name, arguments: { bonus: 1, extra: 2 } });
      expect(other.isError, name).toBe(true);
      expect((other.content as { text: string }[])[0]?.text, name).toContain(
        'Unbekannte Felder „bonus“, „extra“',
      );
    }
    await client.close();
  });
});
