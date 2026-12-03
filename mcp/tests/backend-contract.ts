import { describe, expect, it } from 'vitest';
import { StaleBranchError, type ContentBackend } from '../src/backend.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

/** Behaviour every ContentBackend must show; `create` returns a backend whose main holds the content template. */
export function describeContentBackend(name: string, create: () => Promise<ContentBackend>) {
  describe(`ContentBackend contract: ${name}`, () => {
    it('creates a draft from main, commits to it and leaves main alone', async () => {
      const backend = await create();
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
      const backend = await create();
      const main = (await backend.head('main'))!;
      for (const snapshot of [(await backend.snapshot('main'))!, await backend.snapshotAt(main)]) {
        expect(await snapshot.readText('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.readBytes('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.size('teams/kiga.yaml/x')).toBeUndefined();
        expect(await snapshot.list('teams/kiga.yaml')).toBeUndefined();
      }
    });

    it('refuses a commit on a moved branch', async () => {
      const backend = await create();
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
      const backend = await create();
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
      const backend = await create();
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
      const backend = await create();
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
  });
}
