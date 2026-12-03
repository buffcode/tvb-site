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

export interface GitOptions {
  /** Kill git after this many milliseconds. */
  timeoutMs?: number;
  /** Never ask for a password or host key: a missing credential fails instead of hanging. */
  nonInteractive?: boolean;
  /** Return stdout as raw bytes, untrimmed (file contents, media). */
  binary?: boolean;
}

/** Output limit for binary reads; media files can be several megabytes. */
const BINARY_MAX_BUFFER = 256 * 1024 * 1024;

/** Network calls (push) must fail fast and quietly when the remote is unreachable. */
export const PUSH_OPTIONS: GitOptions = { timeoutMs: 30_000, nonInteractive: true };

/** Hides credentials in URLs (`://user:secret@host` becomes `://***@host`) before text is logged. */
export function redactCredentials(text: string): string {
  return text.replace(/:\/\/[^\s/@]+@/g, '://***@');
}

export function git(
  cwd: string,
  args: string[],
  options: GitOptions & { binary: true },
): Promise<Buffer>;
export function git(cwd: string, args: string[], options?: GitOptions): Promise<string>;
export async function git(
  cwd: string,
  args: string[],
  options: GitOptions = {},
): Promise<string | Buffer> {
  const interactive: NodeJS.ProcessEnv = options.nonInteractive
    ? {
        GIT_TERMINAL_PROMPT: '0',
        ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }),
      }
    : {};
  try {
    const { stdout } = await run(
      'git',
      ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd,
        env: { ...process.env, ...interactive, ...ENV },
        ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
        ...(options.binary ? { encoding: 'buffer' as const, maxBuffer: BINARY_MAX_BUFFER } : {}),
      },
    );
    return Buffer.isBuffer(stdout) ? stdout : stdout.trim();
  } catch (error) {
    const failure = error as { stderr?: unknown; killed?: boolean };
    const stderr = String(failure.stderr ?? '');
    throw new GitError(
      args,
      failure.killed ? `${stderr}\ngit wurde nach ${options.timeoutMs} ms abgebrochen` : stderr,
    );
  }
}
