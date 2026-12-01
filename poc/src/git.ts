import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** A failed git command. `stderr` is for logs only, never for tool responses. */
export class GitError extends Error {
  readonly args: readonly string[];
  readonly stderr: string;

  constructor(args: readonly string[], stderr: string) {
    super(`git ${args[0] ?? ''} fehlgeschlagen`);
    this.args = args;
    this.stderr = stderr;
  }
}

const ENV = {
  GIT_COMMITTER_NAME: 'TVB MCP',
  GIT_COMMITTER_EMAIL: 'mcp@localhost',
  GIT_CONFIG_NOSYSTEM: '1',
};

export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(
      'git',
      ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
      { cwd, env: { ...process.env, ...ENV } },
    );
    return stdout.trim();
  } catch (error) {
    throw new GitError(args, String((error as { stderr?: unknown }).stderr ?? ''));
  }
}
