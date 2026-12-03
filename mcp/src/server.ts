import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Config } from './config.ts';
import { ContentRepo } from './content-repo.ts';
import { buildInstructions } from './instructions.ts';
import { LocalGitBackend } from './local-backend.ts';
import { LocalUploadStore } from './local-uploads.ts';
import { registerTools } from './tools/index.ts';

export async function createServer(config: Config): Promise<McpServer> {
  z.config(z.locales.de());
  const backend = new LocalGitBackend(config.pocDir, { remote: config.contentRemote });
  const repo = new ContentRepo(backend, config.editor);
  const author = { name: config.editor.name, email: config.editor.email };
  const main = await backend.snapshot('main');
  const server = new McpServer(
    { name: 'tvb-website', version: '0.1.0' },
    { instructions: await buildInstructions(main) },
  );
  registerTools(server, {
    config,
    repo,
    backend,
    author,
    uploads: new LocalUploadStore(config.pocDir),
  });
  return server;
}
