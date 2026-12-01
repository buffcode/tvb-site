import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { buildInstructions } from '../src/instructions.ts';
import { createServer } from '../src/server.ts';
import { createTestPoc, TEMPLATE_DIR } from './helpers.ts';

const TOOLS = [
  'discard_draft',
  'get_content',
  'get_preview',
  'list_content',
  'publish_draft',
  'request_upload',
  'save_event',
  'save_news',
  'save_team',
];

describe('instructions', () => {
  it('contain the workflow and every editorial rule from AGENTS.md', async () => {
    const instructions = await buildInstructions(TEMPLATE_DIR);
    expect(instructions).toContain('publish_draft');
    const rules = (await readFile(join(TEMPLATE_DIR, 'AGENTS.md'), 'utf8'))
      .split('\n')
      .filter((line) => /^\d+\. /.test(line));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(instructions).toContain(rule);
  });
});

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
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS);
    expect(tools.find((tool) => tool.name === 'publish_draft')?.annotations?.destructiveHint).toBe(
      true,
    );

    const result = await client.callTool({
      name: 'save_news',
      arguments: { title: 'Über das Protokoll', date: '2026-12-01', text: 'Hallo' },
    });
    expect(result.isError).toBeFalsy();
    expect(await git(repo.draftDir, ['log', '-1', '--format=%an'])).toBe('Erika Muster');
    await client.close();
  });
});
