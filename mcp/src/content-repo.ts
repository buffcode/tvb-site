import { MergeRefusedError, type ChangedFile, type ContentBackend } from './backend.ts';
import type { Editor } from './tool-config.ts';

/** Publishing is not possible; the message is German and safe to show. */
export class PublishError extends Error {}

/** The editing session of one editor: their draft branch `draft/<slug>` on top of the backend. */
export class ContentRepo {
  readonly branch: string;
  private readonly backend: ContentBackend;

  constructor(backend: ContentBackend, editor: Editor) {
    this.backend = backend;
    this.branch = `draft/${editor.slug}`;
  }

  /** Message of the last failed push to the remote; the next successful push clears it. */
  get syncError(): string | undefined {
    return this.backend.syncError;
  }

  async hasDraft(): Promise<boolean> {
    return (await this.backend.head(this.branch)) !== undefined;
  }

  /** The draft head; throws when there is no draft. */
  async head(): Promise<string> {
    const head = await this.backend.head(this.branch);
    if (head === undefined) throw new Error(`Es gibt keinen Entwurf ${this.branch}`);
    return head;
  }

  /** Commit subjects on the draft that live does not have yet, newest first. */
  async changes(): Promise<string[]> {
    return (await this.backend.log('main', this.branch)).map((commit) => commit.subject);
  }

  /** Files the draft's commits changed (renames carry `oldPath`); later live changes do not show. */
  changedFiles(): Promise<ChangedFile[]> {
    return this.backend.diff('main', this.branch);
  }

  /** Every `draft/*` branch with the number of commits that main does not have yet. */
  async listDrafts(): Promise<{ branch: string; ahead: number }[]> {
    return (await this.backend.branches('draft/', 'main')).map(({ name, ahead }) => ({
      branch: name,
      ahead,
    }));
  }

  /** Fast-forwards main to `head`, the draft head that was checked; refuses if the draft moved since. */
  async publish(head: string): Promise<void> {
    try {
      await this.backend.merge(this.branch, head, 'main');
    } catch (error) {
      if (error instanceof MergeRefusedError) throw new PublishError(error.message);
      throw error;
    }
  }

  /** Puts the draft back to live, dropping its commits. */
  async discard(): Promise<void> {
    // A draft branch whose working state is gone gets it back first; a no-op otherwise.
    await this.backend.createBranch(this.branch, 'main');
    const main = await this.backend.head('main');
    if (main === undefined) throw new Error('Es gibt keinen Branch main');
    await this.backend.resetBranch(this.branch, main);
  }
}
