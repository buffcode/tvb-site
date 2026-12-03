import { access, mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { SourceEntry } from '@tvb/schema';
import {
  MergeCommitError,
  MergeRefusedError,
  RollbackFailedError,
  StaleBranchError,
  type BuildState,
  type ChangedFile,
  type CommitInfo,
  type CommitInput,
  type ContentBackend,
  type FileChange,
  type Snapshot,
} from './backend.ts';
import { git, PUSH_OPTIONS, redactCredentials, type GitError } from './git.ts';
import { directorySnapshot } from './snapshot-dir.ts';
import { readStatus } from './status.ts';

const DRAFT = /^draft\/([a-z0-9][a-z0-9-]*)$/;

/** `--name-status` output split into its fields (on NUL or tab) as changed files. */
function parseNameStatus(fields: string[]): ChangedFile[] {
  const files: ChangedFile[] = [];
  for (let i = 0; i < fields.length;) {
    const code = fields[i] ?? '';
    if (code.startsWith('R') || code.startsWith('C')) {
      const oldPath = fields[i + 1] ?? '';
      const path = fields[i + 2] ?? '';
      files.push(code.startsWith('R') ? { status: 'R', path, oldPath } : { status: 'A', path });
      i += 3;
    } else {
      const path = fields[i + 1] ?? '';
      files.push({ status: code.startsWith('A') ? 'A' : code.startsWith('D') ? 'D' : 'M', path });
      i += 2;
    }
  }
  return files;
}

const nulFields = (out: string) => out.split('\0').filter(Boolean);

/**
 * The content repository of the local poc: `main` checked out in `<pocDir>/content`, each
 * `draft/<slug>` in its own worktree `<pocDir>/drafts/<slug>`. With a remote, draft branches are
 * pushed after every change and a publish reaches the remote main before the local one.
 */
export class LocalGitBackend implements ContentBackend {
  readonly contentDir: string;
  private readonly pocDir: string;
  private readonly remote: string | undefined;
  private readonly pushOptions: typeof PUSH_OPTIONS;
  /** Message of the last failed draft push; the next successful push clears it. */
  syncError: string | undefined;

  constructor(
    pocDir: string,
    options: { remote?: string | undefined; pushTimeoutMs?: number } = {},
  ) {
    this.pocDir = pocDir;
    this.contentDir = join(pocDir, 'content');
    this.remote = options.remote;
    this.pushOptions = {
      ...PUSH_OPTIONS,
      timeoutMs: options.pushTimeoutMs ?? PUSH_OPTIONS.timeoutMs,
    };
  }

  draftDir(branch: string): string {
    const slug = DRAFT.exec(branch)?.[1];
    if (!slug) throw new Error('Unbekannter Branch');
    return join(this.pocDir, 'drafts', slug);
  }

  /** The working tree that has `branch` checked out. */
  private dirOf(branch: string): string {
    return branch === 'main' ? this.contentDir : this.draftDir(branch);
  }

  private async hasWorktree(branch: string): Promise<boolean> {
    try {
      await access(join(this.draftDir(branch), '.git'));
      return true;
    } catch {
      return false;
    }
  }

  /** Writes the cause of a failed push to the server log (stderr), without credentials. */
  private logPushFailure(what: string, error: unknown): void {
    const cause = (error as Partial<GitError>).stderr?.trim();
    process.stderr.write(
      `Push (${what}) fehlgeschlagen${cause ? `: ${redactCredentials(cause)}` : ''}\n`,
    );
  }

  /** Deletes a draft branch from the remote; a failure is remembered like a failed push. */
  private async pushDelete(branch: string): Promise<void> {
    if (!this.remote) return;
    try {
      await git(
        this.contentDir,
        ['push', '-q', this.remote, `:refs/heads/${branch}`],
        this.pushOptions,
      );
      this.syncError = undefined;
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : String(error);
      this.logPushFailure(branch, error);
    }
  }

  /** Pushes a draft branch to the remote; a failure is remembered, the next push catches up (force). */
  private async pushDraft(branch: string): Promise<void> {
    if (!this.remote) return;
    try {
      await git(
        this.contentDir,
        ['push', '-q', '--force', this.remote, `${branch}:refs/heads/${branch}`],
        this.pushOptions,
      );
      this.syncError = undefined;
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : String(error);
      this.logPushFailure(branch, error);
    }
  }

  /**
   * Full id of the commit a caller-supplied revision names; throws when there is none. Later git
   * calls get this id, so a revision can never be read as an option (`--output=…`).
   */
  private rev(revision: string): Promise<string> {
    return git(this.contentDir, [
      'rev-parse',
      '--verify',
      '-q',
      '--end-of-options',
      `${revision}^{commit}`,
    ]);
  }

  async head(branch: string): Promise<string | undefined> {
    try {
      return await git(this.contentDir, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
    } catch {
      return undefined;
    }
  }

  async snapshot(branch: string): Promise<Snapshot | undefined> {
    const dir = this.dirOf(branch);
    const head = await this.head(branch);
    if (!head) return undefined;
    if (branch !== 'main' && !(await this.hasWorktree(branch))) return undefined;
    return directorySnapshot(dir, branch, head);
  }

  async snapshotAt(commit: string): Promise<Snapshot> {
    const cwd = this.contentDir;
    const id = await this.rev(commit);
    /** Whether `path` is a file (blob) at the commit; folders and missing paths are not. */
    const isFile = async (path: string): Promise<boolean> => {
      try {
        return (await git(cwd, ['cat-file', '-t', `${id}:${path}`])) === 'blob';
      } catch {
        return false;
      }
    };
    const bytes = async (path: string): Promise<Buffer | undefined> =>
      (await isFile(path)) ? git(cwd, ['show', `${id}:${path}`], { binary: true }) : undefined;
    return {
      ref: commit,
      commit: id,
      async list(path) {
        const out = await git(cwd, ['ls-tree', '-z', id, ...(path ? ['--', `${path}/`] : [])]);
        const entries = nulFields(out).map((line): SourceEntry => {
          const [info = '', name = ''] = line.split('\t');
          const mode = info.split(' ')[0];
          const kind = mode === '040000' ? 'directory' : mode === '120000' ? 'symlink' : 'file';
          return { name: name.slice(name.lastIndexOf('/') + 1), kind };
        });
        return entries.length > 0 ? entries : undefined;
      },
      async size(path) {
        if (!(await isFile(path))) return undefined;
        return Number(await git(cwd, ['cat-file', '-s', `${id}:${path}`]));
      },
      async readText(path) {
        return (await bytes(path))?.toString('utf8');
      },
      async readBytes(path) {
        const buffer = await bytes(path);
        return buffer && new Uint8Array(buffer);
      },
    };
  }

  async createBranch(name: string, from: string): Promise<void> {
    const dir = this.draftDir(name);
    if (await this.hasWorktree(name)) return;
    const existing = await git(this.contentDir, ['branch', '--list', name]);
    await git(
      this.contentDir,
      existing
        ? ['worktree', 'add', '-q', dir, name]
        : ['worktree', 'add', '-q', '-b', name, dir, await this.rev(from)],
    );
  }

  async deleteBranch(name: string): Promise<void> {
    if (name === 'main') throw new Error('Der Hauptzweig main kann nicht gelöscht werden');
    const dir = this.draftDir(name);
    if (await this.hasWorktree(name)) {
      await git(this.contentDir, ['worktree', 'remove', '--force', dir]);
    }
    await git(this.contentDir, ['branch', '-D', name]);
    await this.pushDelete(name);
  }

  async resetBranch(name: string, to: string): Promise<void> {
    const dir = this.draftDir(name);
    await git(dir, ['reset', '--hard', '-q', await this.rev(to)]);
    await git(dir, ['clean', '-fdq']);
    await this.pushDraft(name);
  }

  /** `path` inside `dir`; refuses absolute paths, paths that leave it and anything in `.git`. */
  private static inside(dir: string, path: string): string {
    const target = resolve(dir, path);
    const rel = relative(dir, target);
    if (
      !rel ||
      rel.startsWith(`..${sep}`) ||
      rel === '..' ||
      isAbsolute(rel) ||
      rel.split(sep).some((segment) => segment.toLowerCase() === '.git')
    ) {
      throw new Error(`Ungültiger Pfad: ${path}`);
    }
    return target;
  }

  /** Removes the folders above `targets` that are empty now, up to (never including) `dir`. */
  private static async pruneEmptyFolders(dir: string, targets: string[]): Promise<void> {
    for (const target of targets) {
      for (let folder = dirname(target); folder !== dir && folder.startsWith(dir + sep);) {
        try {
          await rmdir(folder);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break;
        }
        folder = dirname(folder);
      }
    }
  }

  async commit(input: CommitInput): Promise<string> {
    const { branch, expectedParent } = input;
    const dir = this.dirOf(branch);
    if ((await this.head(branch)) !== expectedParent) throw new StaleBranchError();
    if (branch !== 'main' && !(await this.hasWorktree(branch))) {
      throw new Error(`Der Entwurf ${branch} hat kein Arbeitsverzeichnis`);
    }
    const paths = [...input.writes.map((w) => w.path), ...input.deletes];
    const targets = paths.map((path) => LocalGitBackend.inside(dir, path));
    if (paths.length === 0) return expectedParent;
    try {
      for (const [i, write] of input.writes.entries()) {
        const target = targets[i]!;
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, write.content);
      }
      const deleted = targets.slice(input.writes.length);
      for (const target of deleted) await rm(target, { force: true });
      await LocalGitBackend.pruneEmptyFolders(dir, deleted);
      // A delete of a file git does not know matches nothing, and `git add` refuses such a path.
      const tracked = input.deletes.length
        ? nulFields(await git(dir, ['ls-files', '-z', '--', ...input.deletes]))
        : [];
      const staged = [...input.writes.map((w) => w.path), ...tracked];
      if (staged.length === 0) return expectedParent;
      await git(dir, ['add', '-A', '--', ...staged]);
      try {
        await git(dir, ['diff', '--cached', '--quiet']);
        return expectedParent;
      } catch {
        // exit code 1: there are staged changes
      }
      const author = `${input.author.name} <${input.author.email}>`;
      await git(dir, ['commit', '-q', '-m', input.message, '--author', author]);
    } catch (error) {
      try {
        await git(dir, ['reset', '--hard', '-q', expectedParent]);
        await git(dir, ['clean', '-fdq', '--', ...paths]);
        await LocalGitBackend.pruneEmptyFolders(dir, targets);
      } catch (rollbackError) {
        const cause = (rollbackError as Partial<GitError>).stderr?.trim() || String(rollbackError);
        process.stderr.write(
          `Zurücksetzen von ${branch} fehlgeschlagen: ${redactCredentials(cause)}\n`,
        );
        throw new RollbackFailedError(error instanceof Error ? error.message : String(error), {
          cause: error,
        });
      }
      throw error;
    }
    if (branch !== 'main') await this.pushDraft(branch);
    return (await this.head(branch))!;
  }

  async merge(source: string, sourceHead: string, target: string): Promise<void> {
    const dir = this.dirOf(target);
    if ((await this.head(source)) !== sourceHead) {
      throw new MergeRefusedError(
        'Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.',
      );
    }
    try {
      await git(this.contentDir, ['merge-base', '--is-ancestor', target, sourceHead]);
    } catch {
      throw new MergeRefusedError(
        'Die Live-Seite hat sich inzwischen geändert. Bitte den Entwurf verwerfen und die Änderung neu anlegen.',
      );
    }
    if (this.remote) {
      try {
        await git(
          this.contentDir,
          ['push', '-q', this.remote, `${sourceHead}:refs/heads/${target}`],
          this.pushOptions,
        );
      } catch (error) {
        this.logPushFailure(target, error);
        throw new MergeRefusedError(
          'Die Live-Seite auf GitHub hat sich geändert oder ist nicht erreichbar. Nichts wurde veröffentlicht; bitte später erneut versuchen.',
        );
      }
    }
    await git(dir, ['merge', '--ff-only', '-q', sourceHead]);
  }

  async branches(prefix: string, base: string): Promise<{ name: string; ahead: number }[]> {
    const baseId = await this.rev(base);
    const out = await git(this.contentDir, [
      'for-each-ref',
      '--format=%(refname:short)',
      `refs/heads/${prefix}`,
    ]);
    const names = out ? out.split('\n') : [];
    return Promise.all(
      names.map(async (name) => ({
        name,
        ahead: Number(await git(this.contentDir, ['rev-list', '--count', `${baseId}..${name}`])),
      })),
    );
  }

  /**
   * Like `log` (`base..head`) this is about the commits of `head`: `base...head` compares from where
   * `head` branched off, so a later change on `base` does not show up reversed.
   */
  async diff(base: string, head: string): Promise<ChangedFile[]> {
    const [baseId, headId] = [await this.rev(base), await this.rev(head)];
    const out = await git(this.contentDir, [
      'diff',
      '-z',
      '--name-status',
      '-M',
      `${baseId}...${headId}`,
    ]);
    return parseNameStatus(nulFields(out));
  }

  async log(base: string, head: string, path?: string): Promise<{ id: string; subject: string }[]> {
    const [baseId, headId] = [await this.rev(base), await this.rev(head)];
    const out = await git(this.contentDir, [
      'log',
      '--format=%H%x1f%s',
      `${baseId}..${headId}`,
      ...(path ? ['--', path] : []),
    ]);
    if (!out) return [];
    return out.split('\n').map((line) => {
      const [id = '', subject = ''] = line.split('\x1f');
      return { id, subject };
    });
  }

  async history(
    branch: string,
    options: { limit: number; path?: string; follow?: boolean },
  ): Promise<CommitInfo[]> {
    const out = await git(this.contentDir, [
      'log',
      `refs/heads/${branch}`,
      '-M',
      '--name-status',
      '--date=iso-strict',
      '--format=%x1e%H%x1f%h%x1f%ad%x1f%an%x1f%s',
      `--max-count=${options.limit}`,
      ...(options.follow ? ['--follow'] : []),
      ...(options.path ? ['--', options.path] : []),
    ]);
    return out
      .split('\x1e')
      .filter(Boolean)
      .map((record) => {
        const [head = '', ...rest] = record.split('\n');
        const [id = '', short = '', date = '', author = '', subject = ''] = head.split('\x1f');
        const files = parseNameStatus(rest.filter(Boolean).flatMap((line) => line.split('\t')));
        return { id, short, date, author, subject, files };
      });
  }

  async findCommit(
    branch: string,
    hex: string,
  ): Promise<{ id: string; short: string; subject: string } | undefined> {
    if (!/^[0-9a-f]{4,40}$/i.test(hex)) return undefined;
    try {
      const id = await git(this.contentDir, ['rev-parse', '--verify', '-q', `${hex}^{commit}`]);
      await git(this.contentDir, ['merge-base', '--is-ancestor', id, `refs/heads/${branch}`]);
      const [short = '', subject = ''] = (
        await git(this.contentDir, ['log', '-1', '--format=%h%x1f%s', id])
      ).split('\x1f');
      return { id, short, subject };
    } catch {
      return undefined;
    }
  }

  async formerPaths(branch: string, path: string): Promise<string[]> {
    const out = await git(this.contentDir, [
      'log',
      '--follow',
      '--name-only',
      '--format=',
      `refs/heads/${branch}`,
      '--',
      path,
    ]);
    const paths: string[] = [];
    for (const line of out.split('\n')) {
      const former = line.trim();
      if (former && !paths.includes(former)) paths.push(former);
    }
    return paths;
  }

  async changesOf(commit: string): Promise<FileChange[]> {
    const id = await this.rev(commit);
    const parents = (await git(this.contentDir, ['rev-list', '--parents', '-n', '1', id])).split(
      ' ',
    );
    if (parents.length > 2) throw new MergeCommitError(`${id} hat mehrere Eltern`);
    const out = await git(this.contentDir, [
      'diff-tree',
      '-z',
      '--root',
      '--no-commit-id',
      '-r',
      '--name-status',
      '--no-renames',
      id,
    ]);
    const at = await this.snapshotAt(id);
    const parent = await this.snapshotAt(`${id}^`).catch(() => undefined);
    return Promise.all(
      parseNameStatus(nulFields(out)).map(async ({ status, path }) => ({
        path,
        before: status === 'A' ? undefined : await parent?.readBytes(path),
        after: status === 'D' ? undefined : await at.readBytes(path),
      })),
    );
  }

  async buildState(branch: string, commit: string): Promise<BuildState> {
    const status = await readStatus(this.pocDir, branch);
    if (!status || status.commit !== commit || status.state === 'building') {
      return { state: 'pending' };
    }
    return status.state === 'ok' ? { state: 'ok' } : { state: 'failed', log: status.log ?? '' };
  }
}
