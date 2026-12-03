import type { McpServer } from '@modelcontextprotocol/server';
import { buildServer } from './build-server.ts';
import type { Config } from './config.ts';
import { ContentRepo } from './content-repo.ts';
import type { ToolContext } from './context.ts';
import { buildInstructions } from './instructions.ts';
import { LocalGitBackend } from './local-backend.ts';
import { LocalUploadStore } from './local-uploads.ts';

/** The server for local use: content in the poc's git repo, uploads in its uploads directory. */
export async function createServer(config: Config): Promise<McpServer> {
  const backend = new LocalGitBackend(config.pocDir, { remote: config.contentRemote });
  const repo = new ContentRepo(backend, config.editor);
  const author = { name: config.editor.name, email: config.editor.email };
  const main = await backend.snapshot('main');
  const ctx: ToolContext = {
    config,
    repo,
    backend,
    author,
    uploads: new LocalUploadStore(config.pocDir),
  };
  return buildServer(ctx, await buildInstructions(main));
}
