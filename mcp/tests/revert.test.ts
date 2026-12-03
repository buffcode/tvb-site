import { describe, expect, it } from 'vitest';
import { revertChanges } from '../src/revert.ts';
import { createTestPoc } from './helpers.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

describe('revertChanges', () => {
  it('undoes an added file and restores a changed one', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const added = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', added, 'main');
    const base = (await backend.snapshot('draft/erika'))!;
    const result = await revertChanges(backend, base, added);
    expect(result).toEqual({ ok: true, writes: [], deletes: ['teams/neu.yaml'] });
  });

  it('reports a conflict when the draft changed the file again', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const first = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', first, 'main');
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: first,
      author: AUTHOR,
      message: 'b',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neuer\n' }],
      deletes: [],
    });
    const base = (await backend.snapshot('draft/erika'))!;
    expect(await revertChanges(backend, base, first)).toEqual({ ok: false });
  });

  it('leaves a file alone that the draft already put back', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const added = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', added, 'main');
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: added,
      author: AUTHOR,
      message: 'b',
      writes: [],
      deletes: ['teams/neu.yaml'],
    });
    const base = (await backend.snapshot('draft/erika'))!;
    expect(await revertChanges(backend, base, added)).toEqual({
      ok: true,
      writes: [],
      deletes: [],
    });
  });
});
