import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig, type Config } from './config.ts';
import { createServer } from './server.ts';

function exit(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  exit((error as Error).message);
}
try {
  await access(join(config.pocDir, 'content', '.git'));
} catch {
  exit(`Kein Inhalts-Repo in ${config.pocDir}. Bitte zuerst "npm run poc:init" ausführen.`);
}
const server = await createServer(config);
await server.connect(new StdioServerTransport());
