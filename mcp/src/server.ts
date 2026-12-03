import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Config } from './config.ts';
import { ContentRepo } from './content-repo.ts';
import { buildInstructions } from './instructions.ts';
import { registerTools } from './tools/index.ts';

export async function createServer(config: Config): Promise<McpServer> {
  z.config(z.locales.de());
  const repo = new ContentRepo(config.pocDir, config.editor, { remote: config.contentRemote });
  const server = new McpServer(
    { name: 'tvb-website', version: '0.1.0' },
    { instructions: await buildInstructions(repo.contentDir) },
  );
  registerTools(server, { config, repo });
  return server;
}
