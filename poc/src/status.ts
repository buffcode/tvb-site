import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Read by the MCP server (mcp/src/status.ts) for get_preview and publish_draft. */
export interface BuildStatus {
  commit: string;
  state: 'building' | 'ok' | 'failed';
  log?: string;
  updatedAt: string;
}

export async function writeStatus(
  pocDir: string,
  branch: string,
  status: BuildStatus,
): Promise<void> {
  const dir = join(pocDir, 'status');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `${branch.replaceAll('/', '-')}.json`),
    JSON.stringify(status, null, 2),
  );
}
