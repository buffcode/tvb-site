import { directorySource, loadContentFromDir } from '@tvb/schema/node';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { discardEntry } from '../src/tools/discard-entry.ts';
import { getContent, listContent } from '../src/tools/read.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveNotice } from '../src/tools/save-notice.ts';
import { createTestPoc } from './helpers.ts';

const text = resultText;

const closure = {
  title: 'Sporthalle gesperrt',
  text: 'Kein **Training** in der Sporthalle.',
  tone: 'warning' as const,
  from: '2026-12-20',
  to: '2027-01-06',
  scope: { venues: ['sporthalle-beispiel'] },
};

describe('save_notice', () => {
  it('creates a notice with an id from the title and validates the content', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveNotice(ctx, closure);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('sporthalle-gesperrt');
    const entry = await readEntry(directorySource(draftDir), 'notices', 'sporthalle-gesperrt');
    expect(entry?.data).toMatchObject(closure);
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
    expect((await repo.changes())[0]).toBe('Hinweis: Sporthalle gesperrt (sporthalle-gesperrt)');
  });

  it('merges sent fields, replaces the scope as a whole and reopens an end with null', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNotice(ctx, closure);
    const changed = await saveNotice(ctx, {
      id: 'sporthalle-gesperrt',
      to: null,
      scope: { teams: ['damen-1'] },
    });
    expect(changed.isError).toBeUndefined();
    const entry = await readEntry(directorySource(draftDir), 'notices', 'sporthalle-gesperrt');
    expect(entry?.data).toMatchObject({
      title: closure.title,
      text: closure.text,
      from: '2026-12-20',
    });
    expect(entry?.data.to).toBeUndefined();
    expect(entry?.data.scope).toEqual({ teams: ['damen-1'] });
  });

  it('refuses a second notice with the same title, a missing text and an empty scope', async () => {
    const { ctx } = await createTestPoc();
    await saveNotice(ctx, closure);
    const twice = await saveNotice(ctx, closure);
    expect(twice.isError).toBe(true);
    expect(text(twice)).toContain('gibt es schon');
    const noText = await saveNotice(ctx, { title: 'Ohne Text', scope: { global: true } });
    expect(noText.isError).toBe(true);
    expect(text(noText)).toContain('einen Text');
    const noScope = await saveNotice(ctx, { title: 'Ohne Bereich', text: 'Text', scope: {} });
    expect(noScope.isError).toBe(true);
    expect(text(noScope)).toContain('Bereich fehlt');
  });

  it('refuses unknown and archived ids and an end before the start', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const unknown = await saveNotice(ctx, { ...closure, scope: { teams: ['herren-9'] } });
    expect(text(unknown)).toContain('Verweis ins Leere: Mannschaft "herren-9" gibt es nicht');
    await archiveContent(ctx, { collection: 'teams', id: 'kiga' });
    const archived = await saveNotice(ctx, { ...closure, scope: { teams: ['kiga'] } });
    expect(text(archived)).toContain('Verweis ins Leere: Mannschaft "kiga" ist archiviert');
    const backwards = await saveNotice(ctx, { ...closure, from: '2027-01-07' });
    expect(text(backwards)).toContain('Ende (to) liegt vor dem Beginn (from)');
    expect(
      await readEntry(directorySource(draftDir), 'notices', 'sporthalle-gesperrt'),
    ).toBeUndefined();
  });
});

describe('notices in the generic tools', () => {
  it('lists, reads, archives and discards notices', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNotice(ctx, closure);
    expect(text(await listContent(ctx, { collection: 'notices' }))).toBe(
      '- sporthalle-gesperrt: Sporthalle gesperrt',
    );
    expect(
      text(await getContent(ctx, { collection: 'notices', id: 'sporthalle-gesperrt' })),
    ).toContain('title: Sporthalle gesperrt');
    const archived = await archiveContent(ctx, {
      collection: 'notices',
      id: 'sporthalle-gesperrt',
    });
    expect(archived.isError).toBeUndefined();
    expect(text(await listContent(ctx, { collection: 'notices' }))).toContain('(archiviert)');
    const discarded = await discardEntry(ctx, { collection: 'notices', id: 'sporthalle-gesperrt' });
    expect(discarded.isError).toBeUndefined();
    expect(
      await readEntry(directorySource(draftDir), 'notices', 'sporthalle-gesperrt'),
    ).toBeUndefined();
  });

  it('renames a notice without a redirect', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNotice(ctx, closure);
    const result = await renameContent(ctx, {
      collection: 'notices',
      id: 'sporthalle-gesperrt',
      newId: 'hallensperrung',
    });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(draftDir), 'notices', 'hallensperrung')).toBeDefined();
    expect(text(result)).toContain('keine eigene Seite');
  });
});

describe('notice references on rename and archive', () => {
  const scoped = {
    title: 'Alles zu',
    text: 'Heute kein Training.',
    scope: {
      teams: ['damen-1'],
      departments: ['tischtennis'],
      venues: ['sporthalle-beispiel'],
    },
  };

  it('rewrites the scope when a team, a department or a venue is renamed', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNotice(ctx, scoped);
    for (const [collection, id, newId] of [
      ['teams', 'damen-1', 'damen-eins'],
      ['departments', 'tischtennis', 'tt'],
      ['venues', 'sporthalle-beispiel', 'halle-biefang'],
    ] as const) {
      const result = await renameContent(ctx, { collection, id, newId });
      expect(result.isError, text(result)).toBeUndefined();
    }
    expect((await readEntry(directorySource(draftDir), 'notices', 'alles-zu'))?.data.scope).toEqual(
      {
        teams: ['damen-eins'],
        departments: ['tt'],
        venues: ['halle-biefang'],
      },
    );
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
  });

  it('refuses to archive what an active notice points to and names the next step', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNotice(ctx, scoped);
    const before = await git(draftDir, ['rev-parse', 'HEAD']);
    for (const [collection, id] of [
      ['teams', 'damen-1'],
      ['departments', 'tischtennis'],
      ['venues', 'sporthalle-beispiel'],
    ] as const) {
      const result = await archiveContent(ctx, { collection, id });
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('Hinweis „Alles zu“ (alles-zu)');
      expect(text(result)).toContain('save_notice');
    }
    expect(await git(draftDir, ['rev-parse', 'HEAD'])).toBe(before);
  });

  it('marks expired notices in the refusal and suggests archiving them first', async () => {
    const { ctx } = await createTestPoc();
    await saveNotice(ctx, { ...scoped, to: '2020-12-31' });
    await saveNotice(ctx, { ...scoped, title: 'Noch offen', to: '2099-12-31' });
    const result = await archiveContent(ctx, { collection: 'teams', id: 'damen-1' });
    expect(result.isError).toBe(true);
    const message = text(result);
    expect(message).toContain('- Hinweis „Alles zu“ (alles-zu), abgelaufen am 31.12.2020\n');
    expect(message).toContain('- Hinweis „Noch offen“ (noch-offen)\n');
    expect(message).toContain(
      'Abgelaufene Hinweise zeigt die Website nicht mehr; archiviere sie zuerst (archive_content mit collection notices).',
    );
  });

  it('archives it once the notice is archived', async () => {
    const { ctx } = await createTestPoc();
    await saveNotice(ctx, scoped);
    await archiveContent(ctx, { collection: 'notices', id: 'alles-zu' });
    const result = await archiveContent(ctx, { collection: 'teams', id: 'damen-1' });
    expect(result.isError).toBeUndefined();
  });
});
