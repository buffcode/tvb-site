import { describe, expect, it } from 'vitest';
import {
  MergeCommitError,
  MergeRefusedError,
  StaleBranchError,
  type ContentBackend,
} from '../src/backend.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

export interface ContractHarness {
  /** A backend whose main holds the content template. */
  backend: ContentBackend;
  /**
   * Puts a merge commit (two parents) on main and returns its id. The interface cannot make one
   * (`merge` only fast-forwards), but a repository may hold them.
   */
  addMergeCommitToMain(): Promise<string>;
}

const decode = (bytes: Uint8Array | undefined) => bytes && new TextDecoder().decode(bytes);

/** Behaviour every ContentBackend must show. */
export function describeContentBackend(name: string, create: () => Promise<ContractHarness>) {
  /** A backend with the draft `draft/erika` created from main. */
  async function withDraft() {
    const harness = await create();
    const { backend } = harness;
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    /** Commits on `branch` at its head; returns the new head. */
    const commit = async (
      branch: string,
      writes: { path: string; content: string | Uint8Array }[],
      deletes: string[] = [],
      message = 'x',
    ) =>
      backend.commit({
        branch,
        expectedParent: (await backend.head(branch))!,
        author: AUTHOR,
        message,
        writes,
        deletes,
      });
    return { ...harness, main, commit };
  }

  describe(`ContentBackend contract: ${name}`, () => {
    it('creates a draft from main, commits to it and leaves main alone', async () => {
      const { backend } = await create();
      const main = await backend.head('main');
      expect(main).toMatch(/^[0-9a-f]{40}$/);
      expect(await backend.snapshot('draft/erika')).toBeUndefined();
      await backend.createBranch('draft/erika', 'main');
      const head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main!,
        author: AUTHOR,
        message: 'Mannschaft: Test (test)',
        writes: [{ path: 'teams/test.yaml', content: 'name: Test\n' }],
        deletes: [],
      });
      const draft = await backend.snapshot('draft/erika');
      expect(draft?.commit).toBe(head);
      expect(await draft?.readText('teams/test.yaml')).toBe('name: Test\n');
      expect(await (await backend.snapshot('main'))?.readText('teams/test.yaml')).toBeUndefined();
      expect(await backend.diff('main', 'draft/erika')).toEqual([
        { status: 'A', path: 'teams/test.yaml' },
      ]);
      expect((await backend.log('main', 'draft/erika')).map((c) => c.subject)).toEqual([
        'Mannschaft: Test (test)',
      ]);
      expect(await backend.branches('draft/', 'main')).toEqual([{ name: 'draft/erika', ahead: 1 }]);
    });

    it('reads nothing below a file, at a branch head and at a commit', async () => {
      const { backend } = await create();
      const main = (await backend.head('main'))!;
      for (const snapshot of [(await backend.snapshot('main'))!, await backend.snapshotAt(main)]) {
        expect(await snapshot.readText('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.readBytes('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.size('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.list('teams/kiga.yaml')).toBeUndefined();
      }
    });

    it('refuses a commit on a moved branch', async () => {
      const { backend } = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const write = { path: 'teams/a.yaml', content: 'name: A\n' };
      const head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'a',
        writes: [write],
        deletes: [],
      });
      await expect(
        backend.commit({
          branch: 'draft/erika',
          expectedParent: main,
          author: AUTHOR,
          message: 'b',
          writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }],
          deletes: [],
        }),
      ).rejects.toBeInstanceOf(StaleBranchError);
      expect(await backend.head('draft/erika')).toBe(head);
      expect(
        await (await backend.snapshot('draft/erika'))?.readText('teams/b.yaml'),
      ).toBeUndefined();
    });

    it('returns the parent when a commit changes nothing, and deletes files', async () => {
      const { backend } = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const same = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'x',
        writes: [],
        deletes: [],
      });
      expect(same).toBe(main);
      const snapshot = (await backend.snapshot('draft/erika'))!;
      const [firstTeam] = (await snapshot.list('teams')) ?? [];
      const head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'weg',
        writes: [],
        deletes: [`teams/${firstTeam!.name}`],
      });
      expect(
        await (await backend.snapshot('draft/erika'))?.readText(`teams/${firstTeam!.name}`),
      ).toBeUndefined();
      expect(head).not.toBe(main);
    });

    it('merges a checked draft head into main and resets a draft', async () => {
      const { backend } = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'neu',
        writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
        deletes: [],
      });
      await backend.merge('draft/erika', head, 'main');
      expect(await backend.head('main')).toBe(head);
      expect((await backend.history('main', { limit: 1 }))[0]).toMatchObject({
        id: head,
        subject: 'neu',
        files: [{ status: 'A', path: 'teams/neu.yaml' }],
      });
      expect(await backend.findCommit('main', head.slice(0, 7))).toMatchObject({
        id: head,
        subject: 'neu',
      });
      const changes = await backend.changesOf(head);
      expect(changes.map((c) => [c.path, c.before, new TextDecoder().decode(c.after)])).toEqual([
        ['teams/neu.yaml', undefined, 'name: Neu\n'],
      ]);
      expect(await (await backend.snapshotAt(main)).readText('teams/neu.yaml')).toBeUndefined();
      await backend.resetBranch('draft/erika', main);
      expect(await backend.head('draft/erika')).toBe(main);
    });

    it('refuses to merge a draft that moved after the check', async () => {
      const { backend } = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const first = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'a',
        writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }],
        deletes: [],
      });
      await backend.commit({
        branch: 'draft/erika',
        expectedParent: first,
        author: AUTHOR,
        message: 'b',
        writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }],
        deletes: [],
      });
      await expect(backend.merge('draft/erika', first, 'main')).rejects.toThrow(
        'während der Prüfung',
      );
      expect(await backend.head('main')).toBe(main);
    });

    it('returns the parent for writes equal to the current content, without an empty commit', async () => {
      const { backend, main } = await withDraft();
      const snapshot = (await backend.snapshot('draft/erika'))!;
      const current = (await snapshot.readText('teams/kiga.yaml'))!;
      const result = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'gleich',
        writes: [{ path: 'teams/kiga.yaml', content: current }],
        deletes: [],
      });
      expect(result).toBe(main);
      expect(await backend.head('draft/erika')).toBe(main);
      expect(await backend.log('main', 'draft/erika')).toEqual([]);
    });

    it('ignores deletes of files that do not exist', async () => {
      const { backend, main, commit } = await withDraft();
      const gone = 'teams/gibt-es-nicht.yaml';
      expect(await commit('draft/erika', [], [gone])).toBe(main);
      const head = await commit(
        'draft/erika',
        [{ path: 'teams/da.yaml', content: 'name: Da\n' }],
        [gone],
      );
      expect(head).not.toBe(main);
      expect(await backend.diff('main', 'draft/erika')).toEqual([
        { status: 'A', path: 'teams/da.yaml' },
      ]);
    });

    it('writes bytes as they are and reads them back at the head and at any commit', async () => {
      const { backend, commit } = await withDraft();
      const bytes = new Uint8Array([0, 255, 10, 13, 128, 10]);
      const head = await commit('draft/erika', [{ path: 'media/neu/bild.bin', content: bytes }]);
      const draft = (await backend.snapshot('draft/erika'))!;
      expect(await draft.readBytes('media/neu/bild.bin')).toEqual(bytes);
      expect(await draft.size('media/neu/bild.bin')).toBe(6);
      const atHead = await backend.snapshotAt(head);
      expect(atHead.commit).toBe(head);
      expect(await atHead.readBytes('media/neu/bild.bin')).toEqual(bytes);
      expect(await atHead.size('media/neu/bild.bin')).toBe(6);
      expect(await atHead.list('media/neu')).toEqual([{ name: 'bild.bin', kind: 'file' }]);
      expect(await draft.list('media/neu')).toEqual([{ name: 'bild.bin', kind: 'file' }]);
    });

    it('lists folders with their kinds and answers undefined for missing ones', async () => {
      const { backend, main, commit } = await withDraft();
      const head = await commit('draft/erika', [
        { path: 'teams/ordner/tief/x.yaml', content: 'name: X\n' },
      ]);
      for (const snapshot of [
        (await backend.snapshot('draft/erika'))!,
        await backend.snapshotAt(head),
      ]) {
        expect((await snapshot.list(''))?.find((entry) => entry.name === 'teams')).toEqual({
          name: 'teams',
          kind: 'directory',
        });
        expect((await snapshot.list('teams'))?.find((e) => e.name === 'kiga.yaml')).toEqual({
          name: 'kiga.yaml',
          kind: 'file',
        });
        expect((await snapshot.list('teams'))?.find((e) => e.name === 'ordner')).toEqual({
          name: 'ordner',
          kind: 'directory',
        });
        expect(await snapshot.list('teams/ordner/tief')).toEqual([
          { name: 'x.yaml', kind: 'file' },
        ]);
        expect(await snapshot.list('gibt-es-nicht')).toBeUndefined();
        expect(await snapshot.readText('teams/fehlt.yaml')).toBeUndefined();
        expect(await snapshot.readBytes('teams/fehlt.yaml')).toBeUndefined();
        expect(await snapshot.size('teams/fehlt.yaml')).toBeUndefined();
      }
      // A folder is no file at a commit.
      const atHead = await backend.snapshotAt(head);
      expect(await atHead.readText('teams/ordner')).toBeUndefined();
      expect(await atHead.readBytes('teams/ordner')).toBeUndefined();
      expect(await atHead.size('teams/ordner')).toBeUndefined();
      expect(await (await backend.snapshotAt(main)).list('teams/ordner')).toBeUndefined();
    });

    it('drops a folder once its last file is deleted', async () => {
      const { backend, commit } = await withDraft();
      await commit('draft/erika', [{ path: 'teams/ordner/tief/x.yaml', content: 'name: X\n' }]);
      const head = await commit('draft/erika', [], ['teams/ordner/tief/x.yaml']);
      for (const snapshot of [
        (await backend.snapshot('draft/erika'))!,
        await backend.snapshotAt(head),
      ]) {
        expect(await snapshot.list('teams/ordner')).toBeUndefined();
        expect((await snapshot.list('teams'))?.some((e) => e.name === 'ordner')).toBe(false);
      }
    });

    it('creates a branch once and leaves an existing one where it is', async () => {
      const { backend, commit } = await withDraft();
      const head = await commit('draft/erika', [{ path: 'teams/x.yaml', content: 'name: X\n' }]);
      await backend.createBranch('draft/erika', 'main');
      expect(await backend.head('draft/erika')).toBe(head);
      expect(await (await backend.snapshot('draft/erika'))?.readText('teams/x.yaml')).toBe(
        'name: X\n',
      );
    });

    it('resets a branch so that its snapshot shows the target again', async () => {
      const { backend, main, commit } = await withDraft();
      await commit(
        'draft/erika',
        [{ path: 'teams/x.yaml', content: 'name: X\n' }],
        ['teams/kiga.yaml'],
      );
      await backend.resetBranch('draft/erika', main);
      const draft = (await backend.snapshot('draft/erika'))!;
      expect(draft.commit).toBe(main);
      expect(await draft.readText('teams/x.yaml')).toBeUndefined();
      expect(await draft.readText('teams/kiga.yaml')).toBe(
        await (await backend.snapshot('main'))!.readText('teams/kiga.yaml'),
      );
      expect(await backend.branches('draft/', 'main')).toEqual([{ name: 'draft/erika', ahead: 0 }]);
    });

    it('deletes a draft branch and refuses to delete main', async () => {
      const { backend } = await withDraft();
      await backend.deleteBranch('draft/erika');
      expect(await backend.head('draft/erika')).toBeUndefined();
      expect(await backend.branches('draft/', 'main')).toEqual([]);
      await expect(backend.deleteBranch('main')).rejects.toThrow();
      expect(await backend.head('main')).toBeDefined();
    });

    it('reports renames, and compares from where the draft branched off after main moved', async () => {
      const { backend, commit } = await withDraft();
      const kiga = (await (await backend.snapshot('main'))!.readText('teams/kiga.yaml'))!;
      await commit(
        'draft/erika',
        [{ path: 'teams/kiga-neu.yaml', content: kiga }],
        ['teams/kiga.yaml'],
      );
      await backend.createBranch('draft/max', 'main');
      const other = await commit('draft/max', [{ path: 'teams/max.yaml', content: 'name: Max\n' }]);
      await backend.merge('draft/max', other, 'main');
      expect(await backend.diff('main', 'draft/erika')).toEqual([
        { status: 'R', path: 'teams/kiga-neu.yaml', oldPath: 'teams/kiga.yaml' },
      ]);
      expect(await backend.branches('draft/', 'main')).toEqual([
        { name: 'draft/erika', ahead: 1 },
        { name: 'draft/max', ahead: 0 },
      ]);
    });

    it('refuses to merge when the target is no ancestor of the head', async () => {
      const { backend, commit } = await withDraft();
      const head = await commit('draft/erika', [{ path: 'teams/x.yaml', content: 'name: X\n' }]);
      await backend.createBranch('draft/max', 'main');
      const other = await commit('draft/max', [{ path: 'teams/max.yaml', content: 'name: Max\n' }]);
      await backend.merge('draft/max', other, 'main');
      const error = await backend.merge('draft/erika', head, 'main').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MergeRefusedError);
      expect((error as Error).message).toContain('Live-Seite hat sich inzwischen geändert');
      expect(await backend.head('main')).toBe(other);
    });

    it('follows a file through a rename in history, log and former paths', async () => {
      const { backend, main, commit } = await withDraft();
      const text = 'name: Eine Mannschaft mit Namen\n';
      const added = await commit(
        'draft/erika',
        [{ path: 'teams/alt.yaml', content: text }],
        [],
        'neu',
      );
      const renamed = await commit(
        'draft/erika',
        [{ path: 'teams/neu.yaml', content: text }],
        ['teams/alt.yaml'],
        'umbenannt',
      );
      // Added and renamed inside the draft: only the addition shows against main.
      expect(await backend.diff('main', 'draft/erika')).toEqual([
        { status: 'A', path: 'teams/neu.yaml' },
      ]);
      expect(
        (await backend.changesOf(renamed)).map((c) => [c.path, decode(c.before), decode(c.after)]),
      ).toEqual([
        ['teams/alt.yaml', text, undefined],
        ['teams/neu.yaml', undefined, text],
      ]);
      await commit('draft/erika', [{ path: 'teams/x.yaml', content: 'name: X\n' }], [], 'anderes');
      expect(await backend.formerPaths('draft/erika', 'teams/neu.yaml')).toEqual([
        'teams/neu.yaml',
        'teams/alt.yaml',
      ]);
      const followed = await backend.history('draft/erika', {
        limit: 5,
        path: 'teams/neu.yaml',
        follow: true,
      });
      expect(followed.map((c) => c.subject)).toEqual(['umbenannt', 'neu']);
      expect(followed[0]).toMatchObject({
        id: renamed,
        author: 'Erika Muster',
        files: [{ status: 'R', path: 'teams/neu.yaml', oldPath: 'teams/alt.yaml' }],
      });
      expect(followed[1]?.files).toEqual([{ status: 'A', path: 'teams/alt.yaml' }]);
      expect(followed[0]?.short).toBe(renamed.slice(0, followed[0]!.short.length));
      expect(followed[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/);
      expect(
        (await backend.history('draft/erika', { limit: 5, path: 'teams/neu.yaml' })).map(
          (c) => c.subject,
        ),
      ).toEqual(['umbenannt']);
      expect((await backend.history('draft/erika', { limit: 2 })).map((c) => c.subject)).toEqual([
        'anderes',
        'umbenannt',
      ]);
      expect((await backend.history('draft/erika', { limit: 2 }))[1]?.files).toEqual([
        { status: 'R', path: 'teams/neu.yaml', oldPath: 'teams/alt.yaml' },
      ]);
      expect((await backend.log('main', 'draft/erika', 'teams/alt.yaml')).map((c) => c.id)).toEqual(
        [renamed, added],
      );
      expect((await backend.log('main', 'draft/erika')).map((c) => c.subject)).toEqual([
        'anderes',
        'umbenannt',
        'neu',
      ]);
      expect(await backend.log('main', 'main')).toEqual([]);
      expect(main).not.toBe(added);
    });

    it('finds only commits of the given branch and refuses what is no hex prefix', async () => {
      const { backend, main, commit } = await withDraft();
      const head = await commit(
        'draft/erika',
        [{ path: 'teams/x.yaml', content: 'name: X\n' }],
        [],
        'nur im Entwurf',
      );
      expect(await backend.findCommit('main', head.slice(0, 8))).toBeUndefined();
      expect(await backend.findCommit('draft/erika', head.slice(0, 8))).toEqual({
        id: head,
        short: expect.stringMatching(/^[0-9a-f]{4,40}$/),
        subject: 'nur im Entwurf',
      });
      expect(await backend.findCommit('draft/erika', main)).toMatchObject({
        id: main,
      });
      expect(await backend.findCommit('main', 'zz')).toBeUndefined();
      for (const hex of ['zz', 'abc', `${head}0`, '--all', '']) {
        expect(await backend.findCommit('draft/erika', hex)).toBeUndefined();
      }
    });

    it('gives the contents before and after a commit that changes and deletes files', async () => {
      const { backend, commit } = await withDraft();
      const snapshot = (await backend.snapshot('draft/erika'))!;
      const kiga = (await snapshot.readText('teams/kiga.yaml'))!;
      const [person] = ((await snapshot.list('people')) ?? []).filter((e) => e.kind === 'file');
      const personPath = `people/${person!.name}`;
      const personText = (await snapshot.readText(personPath))!;
      const head = await commit(
        'draft/erika',
        [{ path: 'teams/kiga.yaml', content: `${kiga}# geändert\n` }],
        [personPath],
      );
      const changes = (await backend.changesOf(head)).map((c) => [
        c.path,
        decode(c.before),
        decode(c.after),
      ]);
      expect(changes.toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(
        [
          [personPath, personText, undefined],
          ['teams/kiga.yaml', kiga, `${kiga}# geändert\n`],
        ].toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    });

    it('refuses the changes of a merge commit', async () => {
      const { backend, addMergeCommitToMain } = await create();
      const merge = await addMergeCommitToMain();
      expect(await backend.head('main')).toBe(merge);
      await expect(backend.changesOf(merge)).rejects.toBeInstanceOf(MergeCommitError);
    });
  });
}
