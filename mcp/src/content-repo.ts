import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Editor } from './config.ts';
import { git, PUSH_OPTIONS, redactCredentials, type GitError } from './git.ts';

/** Publishing is not possible; the message is German and safe to show. */
export class PublishError extends Error {}

export interface ChangedFile {
  status: 'A' | 'M' | 'D' | 'R';
  path: string;
  oldPath?: string;
}

export class ContentRepo {
  readonly contentDir: string;
  readonly draftDir: string;
  readonly branch: string;
  private readonly editor: Editor;
  private readonly remote: string | undefined;
  private readonly pushOptions: typeof PUSH_OPTIONS;
  /** Message of the last failed draft push; the next successful push clears it. */
  syncError: string | undefined;

  constructor(
    pocDir: string,
    editor: Editor,
    options: { remote?: string | undefined; pushTimeoutMs?: number } = {},
  ) {
    this.editor = editor;
    this.contentDir = join(pocDir, 'content');
    this.draftDir = join(pocDir, 'drafts', editor.slug);
    this.branch = `draft/${editor.slug}`;
    this.remote = options.remote;
    this.pushOptions = {
      ...PUSH_OPTIONS,
      timeoutMs: options.pushTimeoutMs ?? PUSH_OPTIONS.timeoutMs,
    };
  }

  /** Writes the cause of a failed push to the server log (stderr), without credentials. */
  private logPushFailure(what: string, error: unknown): void {
    const cause = (error as Partial<GitError>).stderr?.trim();
    process.stderr.write(
      `Push (${what}) fehlgeschlagen${cause ? `: ${redactCredentials(cause)}` : ''}\n`,
    );
  }

  /** Pushes the draft branch to the remote; a failure is remembered, the next push catches up (force). */
  private async pushDraft(): Promise<void> {
    if (!this.remote) return;
    try {
      await git(
        this.contentDir,
        ['push', '-q', '--force', this.remote, `${this.branch}:refs/heads/${this.branch}`],
        this.pushOptions,
      );
      this.syncError = undefined;
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : String(error);
      this.logPushFailure(this.branch, error);
    }
  }

  async hasDraft(): Promise<boolean> {
    try {
      await access(join(this.draftDir, '.git'));
      return true;
    } catch {
      return false;
    }
  }

  async ensureDraft(): Promise<string> {
    if (await this.hasDraft()) return this.draftDir;
    const existing = await git(this.contentDir, ['branch', '--list', this.branch]);
    await git(
      this.contentDir,
      existing
        ? ['worktree', 'add', '-q', this.draftDir, this.branch]
        : ['worktree', 'add', '-q', '-b', this.branch, this.draftDir, 'main'],
    );
    return this.draftDir;
  }

  /** Stages and commits `paths`; returns the new head, or null if nothing changed. */
  async commit(paths: string[], message: string): Promise<string | null> {
    await git(this.draftDir, ['add', '--', ...paths]);
    try {
      await git(this.draftDir, ['diff', '--cached', '--quiet']);
      return null;
    } catch {
      // exit code 1: there are staged changes
    }
    const author = `${this.editor.name} <${this.editor.email}>`;
    await git(this.draftDir, ['commit', '-q', '-m', message, '--author', author]);
    await this.pushDraft();
    return this.head();
  }

  /** Puts `paths` back to the draft head: tracked files restored, new files removed. */
  async restore(paths: string[]): Promise<void> {
    for (const path of paths) {
      const inHead = await git(this.draftDir, ['ls-tree', '--name-only', 'HEAD', '--', path]);
      if (inHead) {
        await git(this.draftDir, ['checkout', 'HEAD', '--', path]);
      } else {
        await git(this.draftDir, ['rm', '-q', '--cached', '--ignore-unmatch', '--', path]);
        await rm(join(this.draftDir, path), { force: true });
      }
    }
  }

  head(): Promise<string> {
    return git(this.draftDir, ['rev-parse', 'HEAD']);
  }

  /** Commit subjects on the draft that live does not have yet, newest first. */
  async changes(): Promise<string[]> {
    const out = await git(this.draftDir, ['log', '--format=%s', 'main..HEAD']);
    return out ? out.split('\n') : [];
  }

  /**
   * Files the draft's commits changed, with git's one-letter state; renames carry `oldPath`. Like
   * `changes()` (`git log main..HEAD`) this is about the commits on the draft: `git diff main...HEAD`
   * compares from where the draft branched off, so a later change on live does not show up reversed.
   */
  async changedFiles(): Promise<ChangedFile[]> {
    const out = await git(this.draftDir, ['diff', '--name-status', '-M', 'main...HEAD']);
    if (!out) return [];
    return out.split('\n').flatMap((line): ChangedFile[] => {
      const [code, first, second] = line.split('\t');
      if (!code || !first) return [];
      return code.startsWith('R') && second
        ? [{ status: 'R', path: second, oldPath: first }]
        : [{ status: code.startsWith('A') ? 'A' : code.startsWith('D') ? 'D' : 'M', path: first }];
    });
  }

  /** Every `draft/*` branch with the number of commits that main does not have yet. */
  async listDrafts(): Promise<{ branch: string; ahead: number }[]> {
    const out = await git(this.contentDir, [
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads/draft/',
    ]);
    const branches = out ? out.split('\n') : [];
    return Promise.all(
      branches.map(async (branch) => ({
        branch,
        ahead: Number(await git(this.contentDir, ['rev-list', '--count', `main..${branch}`])),
      })),
    );
  }

  /** Fast-forwards main to `head`, the draft head that was checked; refuses if the draft moved since. */
  async publish(head: string): Promise<void> {
    if ((await this.head()) !== head) {
      throw new PublishError(
        'Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.',
      );
    }
    try {
      await git(this.contentDir, ['merge-base', '--is-ancestor', 'main', head]);
    } catch {
      throw new PublishError(
        'Die Live-Seite hat sich inzwischen geändert. Bitte den Entwurf verwerfen und die Änderung neu anlegen.',
      );
    }
    if (this.remote) {
      try {
        await git(
          this.contentDir,
          ['push', '-q', this.remote, `${head}:refs/heads/main`],
          this.pushOptions,
        );
      } catch (error) {
        this.logPushFailure('main', error);
        throw new PublishError(
          'Die Live-Seite auf GitHub hat sich geändert oder ist nicht erreichbar. Nichts wurde veröffentlicht; bitte später erneut versuchen.',
        );
      }
    }
    await git(this.contentDir, ['merge', '--ff-only', '-q', head]);
  }

  async discard(): Promise<void> {
    await git(this.draftDir, ['reset', '--hard', '-q', 'main']);
    await git(this.draftDir, ['clean', '-fdq']);
    await this.pushDraft();
  }

  /** Commit on live (`main`) for a hex id, or undefined if there is none or it is not on `main`. */
  async liveCommit(
    hex: string,
  ): Promise<{ id: string; short: string; subject: string } | undefined> {
    if (!/^[0-9a-f]{4,40}$/i.test(hex)) return undefined;
    try {
      const id = await git(this.contentDir, ['rev-parse', '--verify', '-q', `${hex}^{commit}`]);
      await git(this.contentDir, ['merge-base', '--is-ancestor', id, 'main']);
      const [short = '', subject = ''] = (
        await git(this.contentDir, ['log', '-1', '--format=%h%x1f%s', id])
      ).split('\x1f');
      return { id, short, subject };
    } catch {
      return undefined;
    }
  }

  /** Newest-first commits of live; `path` limits them to one file (renames followed) or folder. */
  async liveHistory(options: { limit: number; path?: string; follow?: boolean }): Promise<
    {
      short: string;
      date: string;
      author: string;
      subject: string;
      files: ChangedFile[];
    }[]
  > {
    const out = await git(this.contentDir, [
      'log',
      'main',
      '-M',
      '--name-status',
      '--date=format:%d.%m.%Y %H:%M',
      '--format=%x1e%h%x1f%ad%x1f%an%x1f%s',
      `--max-count=${options.limit}`,
      ...(options.follow ? ['--follow'] : []),
      ...(options.path ? ['--', options.path] : []),
    ]);
    return out
      .split('\x1e')
      .filter(Boolean)
      .map((record) => {
        const [head = '', ...rest] = record.split('\n');
        const [short = '', date = '', author = '', subject = ''] = head.split('\x1f');
        const files = rest.flatMap((line): ChangedFile[] => {
          const [code, first, second] = line.split('\t');
          if (!code || !first) return [];
          return code.startsWith('R') && second
            ? [{ status: 'R', path: second, oldPath: first }]
            : [
                {
                  status: code.startsWith('A') ? 'A' : code.startsWith('D') ? 'D' : 'M',
                  path: first,
                },
              ];
        });
        return { short, date, author, subject, files };
      });
  }

  /**
   * Applies the inverse of a commit to the draft's working tree and index without committing.
   * Returns false on a conflict; the draft is then back at its head.
   */
  async applyRevert(commit: string): Promise<boolean> {
    try {
      await git(this.draftDir, ['revert', '--no-commit', commit]);
      return true;
    } catch {
      await this.abortRevert();
      return false;
    }
  }

  /** Drops an applied but uncommitted revert, so the draft is clean at its head again. */
  async abortRevert(): Promise<void> {
    try {
      await git(this.draftDir, ['revert', '--abort']);
    } catch {
      // no revert in progress (a clean --no-commit revert leaves no state)
    }
    await git(this.draftDir, ['reset', '--hard', '-q', 'HEAD']);
    await git(this.draftDir, ['clean', '-fdq']);
  }
}
