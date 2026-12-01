import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Editor } from './config.ts';
import { git } from './git.ts';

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

  constructor(pocDir: string, editor: Editor) {
    this.editor = editor;
    this.contentDir = join(pocDir, 'content');
    this.draftDir = join(pocDir, 'drafts', editor.slug);
    this.branch = `draft/${editor.slug}`;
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

  /** Files that differ from live (`main`), with git's one-letter state; renames carry `oldPath`. */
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
    await git(this.contentDir, ['merge', '--ff-only', '-q', head]);
  }

  async discard(): Promise<void> {
    await git(this.draftDir, ['reset', '--hard', '-q', 'main']);
    await git(this.draftDir, ['clean', '-fdq']);
  }
}
