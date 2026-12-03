import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { directorySource, loadContentFromDir } from '@tvb/schema/node';
import { describe, expect, it } from 'vitest';
import { readRootFile } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { createServer } from '../src/server.ts';
import { createUpload } from '../src/uploads.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { getHome, saveHome } from '../src/tools/home.ts';
import { getNavigation, saveNavigation } from '../src/tools/navigation.ts';
import { renameContent } from '../src/tools/rename.ts';
import { savePage } from '../src/tools/save-page.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { createTestPoc, editor } from './helpers.ts';
import { resultText, type ToolResult } from '../src/result.ts';

const text = resultText;

const MAIN = [
  { label: 'Verein', children: [{ label: 'Geschichte', target: 'page:geschichte' }] },
  { label: 'Termine', target: 'area:termine' },
  { label: 'Shop', target: 'https://shop.example.org/' },
];

async function receive(pocDir: string, ext: string): Promise<string> {
  const { id } = await createUpload(pocDir, editor);
  const path = join(pocDir, 'uploads', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'datei');
  await writeFile(path, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

describe('get_navigation', () => {
  it('shows the default menu with addresses and says it is the default', async () => {
    const { ctx } = await createTestPoc();
    const answer = text(await getNavigation(ctx));
    expect(answer).toContain('Standardmenü');
    expect(answer).toContain('navigation.yaml');
    expect(answer).toContain('Training');
    expect(answer).toContain('/trainingszeiten/');
    expect(answer).toContain('Mitglied werden');
  });

  it('shows the stored menu and marks broken and archived targets', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await writeFile(
      join(contentDir, 'navigation.yaml'),
      'main:\n  - { label: Weg, target: "page:gibt-es-nicht" }\n  - { label: Termine, target: "area:termine" }\n',
    );
    const answer = text(await getNavigation(ctx));
    expect(answer).not.toContain('Standardmenü');
    expect(answer).toContain('Termine');
    expect(answer).toContain('/termine/');
    expect(answer).toMatch(/Weg.*FEHLT.*gibt es nicht/);
  });
});

async function addClubPages(ctx: Parameters<typeof savePage>[0], count: number) {
  for (let index = 1; index <= count; index += 1) {
    const saved = await savePage(ctx, {
      title: `Vereinsseite ${index}`,
      section: 'club',
      order: 30 + index,
      text: 'Text',
    });
    expect(saved.isError).toBeUndefined();
  }
}

describe('club pages the default menu leaves out', () => {
  it('get_navigation names them and points to save_navigation', async () => {
    const { ctx } = await createTestPoc();
    expect(text(await getNavigation(ctx))).not.toContain('nicht im Menü');
    await addClubPages(ctx, 5);
    const answer = text(await getNavigation(ctx));
    expect(answer).toContain('nicht im Menü');
    expect(answer).toContain('„Vereinsseite 5“ (page:vereinsseite-5)');
    expect(answer).not.toContain('„Vereinsseite 4“ (page:');
    expect(answer).toContain('save_navigation');
  });

  it('save_page with section club gives the same hint when the page does not fit', async () => {
    const { ctx } = await createTestPoc();
    await addClubPages(ctx, 4);
    const fits = await savePage(ctx, {
      title: 'Passt noch',
      section: 'club',
      order: 1,
      text: 'Text',
    });
    expect(text(fits)).not.toContain('nicht im Menü');
    const left = await savePage(ctx, {
      title: 'Ganz hinten',
      section: 'club',
      order: 99,
      text: 'Text',
    });
    expect(left.isError).toBeUndefined();
    expect(text(left)).toContain('nicht im Menü');
    expect(text(left)).toContain('„Ganz hinten“ (page:ganz-hinten)');
    expect(text(left)).toContain('save_navigation');
    const changed = await savePage(ctx, { id: 'ganz-hinten', text: 'Neuer Text' });
    expect(text(changed)).toContain('nicht im Menü');
  });

  it('gives no hint once navigation.yaml exists', async () => {
    const { ctx } = await createTestPoc();
    await saveNavigation(ctx, { main: MAIN });
    await addClubPages(ctx, 4);
    const left = await savePage(ctx, {
      title: 'Ganz hinten',
      section: 'club',
      order: 99,
      text: 'T',
    });
    expect(text(left)).not.toContain('nicht im Menü');
    expect(text(await getNavigation(ctx))).not.toContain('nicht im Menü');
  });
});

describe('save_navigation', () => {
  it('writes navigation.yaml, commits "Navigation geändert" and the file validates', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveNavigation(ctx, { main: MAIN });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('Vorschau');
    expect(await repo.changes()).toEqual(['Navigation geändert']);
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
    const stored = (await readRootFile(directorySource(draftDir), 'navigation.yaml')) as {
      main: unknown[];
    };
    expect(stored.main).toHaveLength(3);
    // the footer of the default menu is kept when only main is sent
    expect(stored).toMatchObject({ footer: [{ label: 'Kontakt', target: 'area:kontakt' }] });
  });

  it('round-trips through get_navigation and names removed main items by label', async () => {
    const { ctx } = await createTestPoc();
    await saveNavigation(ctx, { main: MAIN });
    expect(text(await getNavigation(ctx))).toContain('Geschichte');
    const result = await saveNavigation(ctx, { main: [MAIN[0]!, MAIN[1]!] });
    expect(text(result)).toMatch(/Entfernt.*„Shop“/);
    expect(text(result)).not.toContain('„Termine“');
  });

  it('names the main items of the default menu that disappear', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveNavigation(ctx, { main: MAIN });
    for (const label of ['Abteilungen', 'Mannschaften', 'Training', 'Aktuelles', 'Kontakt']) {
      expect(text(result)).toContain(`„${label}“`);
    }
  });

  it('names removed footer links', async () => {
    const { ctx } = await createTestPoc();
    await saveNavigation(ctx, {
      footer: [
        { label: 'Hallen', target: 'area:hallen' },
        { label: 'Kontakt', target: 'area:kontakt' },
      ],
    });
    const result = await saveNavigation(ctx, {
      footer: [{ label: 'Kontakt', target: 'area:kontakt' }],
    });
    expect(text(result)).toContain('Entfernte Fußzeilen-Links: „Hallen“');
    expect(text(result)).not.toContain('„Kontakt“');
  });

  it('names removed sub items under a kept main item', async () => {
    const { ctx } = await createTestPoc();
    await saveNavigation(ctx, { main: MAIN });
    const result = await saveNavigation(ctx, {
      main: [{ label: 'Verein', target: 'area:vorstand' }, MAIN[1]!, MAIN[2]!],
    });
    expect(text(result)).toContain('„Geschichte“');
  });

  it('replaces only the footer when only footer is sent', async () => {
    const { ctx, draftDir } = await createTestPoc();
    await saveNavigation(ctx, { main: MAIN });
    await saveNavigation(ctx, { footer: [{ label: 'Hallen', target: 'area:hallen' }] });
    const stored = (await readRootFile(directorySource(draftDir), 'navigation.yaml')) as {
      main: unknown[];
      footer: unknown[];
    };
    expect(stored.main).toHaveLength(3);
    expect(stored.footer).toEqual([{ label: 'Hallen', target: 'area:hallen' }]);
  });

  it('refuses invalid menus with a German list and commits nothing', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveNavigation(ctx, {
      main: [{ label: 'Weg', target: 'page:gibt-es-nicht' }],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Nicht gespeichert');
    expect(text(result)).toContain('Verweis ins Leere');
    expect(await repo.changes()).toEqual([]);
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
    expect(await readRootFile(directorySource(draftDir), 'navigation.yaml')).toBeUndefined();
  });

  it('refuses without main and footer', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveNavigation(ctx, {});
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('main');
  });

  it('shows the change in get_preview style listing as "Menü"', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveNavigation(ctx, { main: MAIN });
    const { describeChanges } = await import('../src/changes.ts');
    expect((await describeChanges({ ...ctx, repo })).join('\n')).toContain('Menü');
  });
});

describe('get_home', () => {
  it('shows today’s home page as the default, with numbered sections', async () => {
    const { ctx } = await createTestPoc();
    const answer = text(await getHome(ctx));
    expect(answer).toContain('Standard');
    expect(answer).toContain('home.yaml');
    expect(answer).toMatch(/1\. hero/);
    expect(answer).toMatch(/7\. sponsors/);
  });
});

const SECTIONS = [
  { type: 'notice' as const, title: 'Halle zu', text: 'Kein Training.', tone: 'warning' as const },
  {
    type: 'highlight' as const,
    target: 'news:2026-11-01-saisonstart',
    variant: 'compact' as const,
  },
  { type: 'hero' as const, title: 'Handball in Biefang', variant: 'text' as const },
  { type: 'events' as const, count: 2, variant: 'cards' as const },
];

describe('save_home', () => {
  it('writes home.yaml, commits "Startseite geändert" and round-trips', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveHome(ctx, { sections: SECTIONS });
    expect(result.isError).toBeUndefined();
    expect(await repo.changes()).toEqual(['Startseite geändert']);
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
    const answer = text(await getHome(ctx));
    expect(answer).not.toContain('Standard');
    expect(answer).toContain('2. highlight');
    expect(answer).toContain('Halle zu');
  });

  it('names removed sections by type and title', async () => {
    const { ctx } = await createTestPoc();
    const first = await saveHome(ctx, { sections: SECTIONS });
    // against the default home page: join, sponsors, teams, news and series disappear
    for (const type of ['join', 'sponsors', 'teams', 'news', 'series']) {
      expect(text(first)).toContain(type);
    }
    expect(text(first)).toContain('„Mitmachen“');
    const second = await saveHome(ctx, { sections: SECTIONS.slice(1) });
    expect(text(second)).toMatch(/Entfernt.*notice.*„Halle zu“/s);
    expect(text(second)).not.toContain('Handball in Biefang');
  });

  it('does not report a retitled section that cannot repeat as removed', async () => {
    const { ctx } = await createTestPoc();
    await saveHome(ctx, {
      sections: [
        { type: 'hero', title: 'Alt' },
        {
          type: 'join',
          title: 'Mitmachen',
          text: 'x',
          button: { label: 'L', target: 'area:kontakt' },
        },
        { type: 'notice', title: 'Halle zu', text: 'x' },
      ],
    });
    const result = await saveHome(ctx, {
      sections: [
        { type: 'hero', title: 'Neu' },
        {
          type: 'join',
          title: 'Komm vorbei',
          text: 'x',
          button: { label: 'L', target: 'area:kontakt' },
        },
        { type: 'notice', title: 'Anderer Titel', text: 'x' },
      ],
    });
    expect(text(result)).not.toContain('hero');
    expect(text(result)).not.toContain('join');
    expect(text(result)).toMatch(/Entfernt.*notice „Halle zu“/s);
  });

  it('refuses invalid sections with a German list and commits nothing', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const result = await saveHome(ctx, {
      sections: [{ type: 'highlight', target: 'news:gibt-es-nicht', variant: 'large' }],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Verweis ins Leere');
    expect(await repo.changes()).toEqual([]);
    expect(await readRootFile(directorySource(draftDir), 'home.yaml')).toBeUndefined();
  });

  it('stores an uploaded image as { file, alt } and copies the file', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const uploadId = await receive(pocDir, 'webp');
    const result = await saveHome(ctx, {
      sections: [
        {
          type: 'text-image',
          title: 'Wer wir sind',
          text: 'Ein Verein.',
          image: { uploadId, alt: 'Spielerinnen in der Halle', caption: 'Training' },
          imagePosition: 'left',
        },
      ],
    });
    expect(result.isError).toBeUndefined();
    const stored = (await readRootFile(directorySource(draftDir), 'home.yaml')) as {
      sections: { image: { file: string; alt: string; caption: string } }[];
    };
    const image = stored.sections[0]!.image;
    expect(image.file).toMatch(/^media\/home-text-image-[0-9a-f]+\.webp$/);
    expect(image.alt).toBe('Spielerinnen in der Halle');
    expect(image.caption).toBe('Training');
    expect(await readFile(join(draftDir, image.file), 'utf8')).toBe('datei');
  });

  it('accepts an existing file for the hero image', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveHome(ctx, {
      sections: [
        {
          type: 'hero',
          title: 'Hallo',
          image: { file: 'media/haende-ball.webp', alt: 'Hände am Ball' },
          variant: 'image',
        },
      ],
    });
    expect(result.isError).toBeUndefined();
    const stored = (await readRootFile(directorySource(draftDir), 'home.yaml')) as {
      sections: { image: unknown }[];
    };
    expect(stored.sections[0]?.image).toEqual({
      file: 'media/haende-ball.webp',
      alt: 'Hände am Ball',
    });
  });
});

async function connect() {
  const poc = await createTestPoc();
  const server = await createServer(poc.config);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientTransport);
  return { ...poc, client };
}

describe('strict input of save_home and save_navigation', () => {
  it('refuses an unknown section type and names the allowed ones', async () => {
    const { client, repo } = await connect();
    const result = await client.callTool({
      name: 'save_home',
      arguments: { sections: [{ type: 'banner', title: 'x' }] },
    });
    expect(result.isError).toBe(true);
    const message = text(result as ToolResult);
    expect(message).toContain('Unbekannter Abschnittstyp');
    expect(message).toContain('hero, notice, highlight, events, news, teams, text-image');
    expect(await repo.hasDraft()).toBe(false);
    await client.close();
  });

  it('refuses an unknown field in a section and names the allowed fields', async () => {
    const { client, repo } = await connect();
    const result = await client.callTool({
      name: 'save_home',
      arguments: { sections: [{ type: 'teams', group: 'all', color: 'red' }] },
    });
    expect(result.isError).toBe(true);
    const message = text(result as ToolResult);
    expect(message).toContain('Unbekanntes Feld „color“');
    expect(message).toContain('Erlaubte Felder: type, group');
    expect(await repo.hasDraft()).toBe(false);
    await client.close();
  });

  it('refuses an unknown field in a menu item and names the allowed fields', async () => {
    const { client, repo } = await connect();
    const result = await client.callTool({
      name: 'save_navigation',
      arguments: { main: [{ label: 'A', target: 'area:termine', icon: 'x' }] },
    });
    expect(result.isError).toBe(true);
    const message = text(result as ToolResult);
    expect(message).toContain('Unbekanntes Feld „icon“');
    expect(message).toContain('label, target, children');
    expect(await repo.hasDraft()).toBe(false);
    await client.close();
  });

  it('refuses a team on an events section', async () => {
    const { client } = await connect();
    const result = await client.callTool({
      name: 'save_home',
      arguments: { sections: [{ type: 'events', team: 'damen-1' }] },
    });
    expect(result.isError).toBe(true);
    expect(text(result as ToolResult)).toContain('Erlaubte Felder');
    await client.close();
  });

  it('saves a menu and a home page through the protocol', async () => {
    const { client, repo } = await connect();
    const nav = await client.callTool({
      name: 'save_navigation',
      arguments: { main: MAIN },
    });
    expect(nav.isError).toBeFalsy();
    const home = await client.callTool({
      name: 'save_home',
      arguments: { sections: SECTIONS },
    });
    expect(home.isError).toBeFalsy();
    expect(await repo.changes()).toEqual(['Startseite geändert', 'Navigation geändert']);
    await client.close();
  });
});

async function withUses() {
  const poc = await createTestPoc();
  await savePage(poc.ctx, { title: 'Infos für Eltern', text: 'Hallo' });
  await saveNavigation(poc.ctx, {
    main: [
      {
        label: 'Eltern',
        children: [{ label: 'Infos', target: 'page:infos-fuer-eltern#anmeldung' }],
      },
      { label: 'Termine', target: 'area:termine' },
    ],
  });
  await saveHome(poc.ctx, {
    sections: [
      { type: 'highlight', target: 'page:infos-fuer-eltern', variant: 'large' },
      {
        type: 'join',
        title: 'Mitmachen',
        text: 'Mehr unter [Infos](/infos-fuer-eltern/).',
        button: { label: 'Infos', target: 'page:infos-fuer-eltern' },
      },
    ],
  });
  return poc;
}

async function withFilter() {
  const poc = await createTestPoc();
  await saveTeam(poc.ctx, { id: 'damen-1', league: 'Oberliga' });
  await saveHome(poc.ctx, {
    sections: [
      { type: 'hero', title: 'Hallo' },
      { type: 'news', count: 3, variant: 'cards', team: 'damen-1' },
    ],
  });
  return poc;
}

describe('news filters of the home page', () => {
  it('rename_content rewrites the team filter of a news section in the same commit', async () => {
    const { ctx, repo, draftDir } = await withFilter();
    const before = (await repo.changes()).length;
    const result = await renameContent(ctx, {
      collection: 'teams',
      id: 'damen-1',
      newId: 'damen-eins',
    });
    expect(result.isError).toBeUndefined();
    expect((await repo.changes()).length).toBe(before + 1);
    const home = (await readRootFile(directorySource(draftDir), 'home.yaml')) as {
      sections: { team?: string }[];
    };
    expect(home.sections[1]?.team).toBe('damen-eins');
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
  });

  it('rename_content rewrites the department filter of a news section', async () => {
    const poc = await createTestPoc();
    await saveHome(poc.ctx, {
      sections: [{ type: 'news', count: 3, variant: 'cards', department: 'tischtennis' }],
    });
    const result = await renameContent(poc.ctx, {
      collection: 'departments',
      id: 'tischtennis',
      newId: 'tanz',
    });
    expect(result.isError).toBeUndefined();
    const home = (await readRootFile(directorySource(poc.draftDir), 'home.yaml')) as {
      sections: { department?: string }[];
    };
    expect(home.sections[0]?.department).toBe('tanz');
  });

  it('archive_content refuses and names the filter', async () => {
    const { ctx, repo } = await withFilter();
    const before = await repo.changes();
    const result = await archiveContent(ctx, { collection: 'teams', id: 'damen-1' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Startseite, Abschnitt 2 (news), Filter Mannschaft');
    expect(await repo.changes()).toEqual(before);
  });

  it('archive_content names a department filter', async () => {
    const poc = await createTestPoc();
    await saveHome(poc.ctx, {
      sections: [{ type: 'news', count: 3, variant: 'cards', department: 'tischtennis' }],
    });
    const result = await archiveContent(poc.ctx, { collection: 'departments', id: 'tischtennis' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Filter Abteilung');
  });
});

describe('references in navigation and home', () => {
  it('rename_content rewrites page targets in navigation and home in the same commit', async () => {
    const { ctx, repo, draftDir } = await withUses();
    const before = (await repo.changes()).length;
    const result = await renameContent(ctx, {
      collection: 'pages',
      id: 'infos-fuer-eltern',
      newId: 'eltern',
    });
    expect(result.isError).toBeUndefined();
    expect((await repo.changes()).length).toBe(before + 1);
    const nav = (await readRootFile(directorySource(draftDir), 'navigation.yaml')) as {
      main: { children: { target: string }[] }[];
    };
    expect(nav.main[0]?.children[0]?.target).toBe('page:eltern#anmeldung');
    const home = (await readRootFile(directorySource(draftDir), 'home.yaml')) as {
      sections: { target?: string; text?: string; button?: { target: string } }[];
    };
    expect(home.sections[0]?.target).toBe('page:eltern');
    expect(home.sections[1]?.button?.target).toBe('page:eltern');
    expect(home.sections[1]?.text).toContain('(/eltern/)');
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
  });

  it('rename_content leaves other pages with a similar id alone', async () => {
    const { ctx, draftDir } = await withUses();
    await savePage(ctx, { title: 'Infos für Eltern Zwei', text: 'x' });
    await renameContent(ctx, { collection: 'pages', id: 'infos-fuer-eltern', newId: 'eltern' });
    const home = (await readRootFile(directorySource(draftDir), 'home.yaml')) as {
      sections: { target?: string }[];
    };
    expect(home.sections[0]?.target).toBe('page:eltern');
  });

  it('archive_content refuses while a menu item or section still points to the entry', async () => {
    const { ctx, repo } = await withUses();
    const before = await repo.changes();
    const result = await archiveContent(ctx, { collection: 'pages', id: 'infos-fuer-eltern' });
    expect(result.isError).toBe(true);
    const answer = text(result);
    expect(answer).toContain('Untermenüpunkt „Infos“');
    expect(answer).toContain('„Eltern“');
    expect(answer).toContain('Startseite');
    expect(answer).toContain('Abschnitt 1');
    expect(answer).toContain('Abschnitt 2');
    expect(answer).toContain('save_navigation');
    expect(await repo.changes()).toEqual(before);
  });

  it('archive_content works once nothing points to the entry, and restoring is never refused', async () => {
    const { ctx } = await createTestPoc();
    await savePage(ctx, { title: 'Alte Seite', text: 'x' });
    expect((await archiveContent(ctx, { collection: 'pages', id: 'alte-seite' })).isError).toBe(
      undefined,
    );
    expect(
      (await archiveContent(ctx, { collection: 'pages', id: 'alte-seite', archived: false }))
        .isError,
    ).toBe(undefined);
  });
});
