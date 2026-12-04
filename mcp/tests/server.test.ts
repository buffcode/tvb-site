import { directorySource } from '@tvb/schema/node';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { buildInstructions } from '../src/instructions.ts';
import { buildServer } from '../src/build-server.ts';
import { createServer } from '../src/server.ts';
import { createTestPoc, TEMPLATE_DIR } from './helpers.ts';

const TOOLS = [
  'archive_content',
  'assign_role',
  'check_accessibility',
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
  'save_notice',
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
    const instructions = await buildInstructions(directorySource(TEMPLATE_DIR));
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
    expect(instructions).toContain('gehören in save_notice, mit from und to');
    expect(instructions).toContain('Nach to verschwindet der Hinweis von selbst');
    expect(instructions).toContain(
      'notes eines Ortes (save_venue) ist nur für dauerhafte Hinweise',
    );
    expect(instructions).toContain('setze publishAt in save_news');
    expect(instructions).toContain('mit validFrom (erster gültiger Tag) und replaces');
    expect(instructions).toContain(
      'seoTitle (bis 60 Zeichen) und seoDescription (50 bis 160 Zeichen)',
    );
    expect(instructions).toContain('vor dem Veröffentlichen check_accessibility');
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
  it('builds the server from a tool context and the given instructions', async () => {
    const { ctx } = await createTestPoc();
    const server = buildServer(ctx, 'Anleitung für den Test');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientTransport);
    expect(client.getInstructions()).toBe('Anleitung für den Test');
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS.toSorted());
    const listed = await client.callTool({
      name: 'list_content',
      arguments: { collection: 'teams' },
    });
    expect(listed.isError).toBeFalsy();
  });

  it('lists the tools and saves a post through the protocol', async () => {
    const { config, draftDir } = await createTestPoc();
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
    expect(tools).toHaveLength(33);
    expect(byName('check_accessibility')?.readOnlyHint).toBe(true);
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
    for (const name of ['save_news', 'save_page']) {
      const gallery = tools.find((tool) => tool.name === name)?.inputSchema.properties?.[
        'gallery'
      ] as { description?: string } | undefined;
      expect(gallery?.description, name).toContain('zum Umsortieren');
      expect(gallery?.description, name).toContain('null entfernt die Galerie');
    }
    expect(client.getInstructions()).toContain('Telefonnummer');
    expect(client.getInstructions()).toContain(
      'Fotogalerien (gallery in save_news und save_page, 2 bis 30 Fotos): für jedes Foto ein eigenes request_upload und danach view_upload, dann alle Fotos in einem Aufruf speichern, jedes mit eigener Bildbeschreibung alt. Die Liste wird ganz ersetzt: vorhandene Fotos mit file (siehe get_content) mitschicken, sonst fallen sie weg; zum Umsortieren dieselben file-Einträge in neuer Reihenfolge senden.',
    );
    expect(client.getInstructions()).toContain(
      'Ein optionales Feld entfernst du mit null. So entfernst du auch ein Foto (photo bzw. image null in save_person, save_team, save_news und save_page, image null im hero-Abschnitt von save_home) und eine Fotogalerie (gallery null in save_news und save_page); die Datei wird gelöscht, wenn nichts anderes sie verwendet. Logos (save_sponsor) und Dateien von Dokumenten (save_document) lassen sich nur ersetzen.',
    );
    const eventTool = tools.find((tool) => tool.name === 'save_event');
    const eventField = (key: string) =>
      (eventTool?.inputSchema.properties?.[key] as { description?: string } | undefined)
        ?.description;
    for (const name of ['save_news', 'save_page', 'save_team']) {
      const properties = tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {};
      const field = (key: string) =>
        (properties[key] as { description?: string } | undefined)?.description;
      expect(field('seoTitle'), name).toContain('Suchmaschinen');
      expect(field('seoDescription'), name).toContain('50 bis 160 Zeichen');
    }
    expect(eventField('status')).toContain('Titel nicht ändern');
    expect(eventField('time')).toContain('HH:MM');
    expect(eventField('endTime')).toContain('letzten Tag');
    expect(eventField('end')).toContain('mehrtägigen');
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
    expect(await git(draftDir, ['log', '-1', '--format=%an'])).toBe('Erika Muster');
    await client.close();
  });

  it('serializes parallel tool calls so none of them corrupts the worktree', async () => {
    const { client, repo, draftDir } = await connect();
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
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
    await client.close();
  });

  it('returns an uploaded photo as image content through the protocol', async () => {
    const { client, pocDir } = await connect();
    const answer = await client.callTool({ name: 'request_upload', arguments: {} });
    const answerText = (answer.content as { text: string }[])[0]?.text ?? '';
    expect(answerText).toContain('save_home');
    expect(answerText).toMatch(/save_document[^.]*Bild/);
    const id = /u\/([0-9a-f]{32})/.exec(answerText)?.[1];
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

  it('accepts null for optional fields without default and refuses it for the others in German', async () => {
    const { client, repo } = await connect();
    const created = await client.callTool({
      name: 'save_event',
      arguments: {
        title: 'Spielabend',
        start: '2026-12-19',
        time: '18:00',
        endTime: '21:00',
        venue: 'sporthalle-beispiel',
      },
    });
    expect(created.isError).toBeFalsy();
    const cleared = await client.callTool({
      name: 'save_event',
      arguments: { id: 'spielabend', endTime: null, description: null },
    });
    expect(cleared.isError).toBeFalsy();
    const phone = await client.callTool({
      name: 'save_person',
      arguments: { id: 'erika-mustermann', phone: null },
    });
    expect(phone.isError).toBeFalsy();
    const changes = await repo.changes();
    for (const args of [{ title: null }, { status: null }, { ageClasses: null }]) {
      const refused = await client.callTool({
        name: 'save_event',
        arguments: { id: 'spielabend', ...args },
      });
      expect(refused.isError, JSON.stringify(args)).toBe(true);
      const message = (refused.content as { text: string }[])[0]?.text ?? '';
      expect(message).not.toMatch(/Invalid input|expected|received/);
      expect(message).toMatch(/Ungültige Eingabe|erwartet/);
    }
    const logo = await client.callTool({
      name: 'save_sponsor',
      arguments: { id: 'beispiel-sponsor', logo: null },
    });
    expect(logo.isError).toBe(true);
    expect(await repo.changes()).toEqual(changes);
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

  it('saves a notice through the protocol with the scope defaults filled in', async () => {
    const { client, draftDir } = await connect();
    const result = await client.callTool({
      name: 'save_notice',
      arguments: {
        title: 'Halle zu',
        text: 'Kein Training.',
        to: '2026-12-24',
        scope: { venues: ['sporthalle-beispiel'] },
      },
    });
    expect(result.isError).toBeFalsy();
    const entry = await readEntry(directorySource(draftDir), 'notices', 'halle-zu');
    expect(entry?.data.scope).toEqual({
      global: false,
      teams: [],
      departments: [],
      venues: ['sporthalle-beispiel'],
    });
    const unknown = await client.callTool({
      name: 'save_notice',
      arguments: { id: 'halle-zu', scope: { rooms: ['a'] } },
    });
    expect(unknown.isError).toBe(true);
    await client.close();
  });
});
