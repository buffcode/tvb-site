import { describe, expect, it } from 'vitest';
import { formatIssues, loadContent } from '../src/loader.ts';
import { writeTree } from './helpers.ts';

const venue =
  'name: Sporthalle\nkind: hall\nstreet: Weg 1\npostalCode: "46149"\ncity: Oberhausen\n';

describe('loadContent', () => {
  it('loads valid YAML and Markdown entries with ids and defaults', async () => {
    const dir = await writeTree({
      'venues/halle.yaml': venue,
      'news/saisonstart.md': '---\ntitle: Saisonstart\ndate: 2026-11-01\n---\nEs geht los.\n',
      'media/logo.png': new Uint8Array([137, 80, 78, 71]),
      'AGENTS.md': '# Regeln\n',
    });
    const result = await loadContent(dir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.store.venues[0]).toMatchObject({
      id: 'halle',
      name: 'Sporthalle',
      archived: false,
    });
    expect(result.store.news[0]).toMatchObject({
      id: 'saisonstart',
      body: 'Es geht los.\n',
      teams: [],
    });
    expect(result.store.media).toEqual(['media/logo.png']);
  });

  it('reports a missing content directory', async () => {
    const result = await loadContent('/does/not/exist');
    expect(result).toEqual({
      ok: false,
      issues: [{ file: '/does/not/exist', path: '', message: 'Inhaltsordner nicht gefunden' }],
    });
  });

  it('rejects unknown root entries', async () => {
    const dir = await writeTree({ 'scripts/build.js': 'alert(1)' });
    const result = await loadContent(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual({
      file: 'scripts',
      path: '',
      message: 'Unbekannte Datei oder unbekannter Ordner',
    });
  });

  it('rejects wrong file extensions and invalid ids', async () => {
    const dir = await writeTree({ 'venues/halle.yml': venue, 'venues/Halle_2.yaml': venue });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues).toContainEqual({
      file: 'venues/halle.yml',
      path: '',
      message: 'Nur .yaml-Dateien erlaubt',
    });
    expect(result.issues).toContainEqual({
      file: 'venues/Halle_2.yaml',
      path: '',
      message: 'Dateiname: nur Kleinbuchstaben, Ziffern und Bindestriche',
    });
  });

  it('reports schema violations with file and field path', async () => {
    const dir = await writeTree({ 'venues/halle.yaml': venue.replace('"46149"', '"4614"') });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues).toContainEqual({
      file: 'venues/halle.yaml',
      path: 'postalCode',
      message: 'Postleitzahl mit 5 Ziffern angeben',
    });
  });

  it('reports invalid YAML and missing frontmatter', async () => {
    const dir = await writeTree({
      'venues/halle.yaml': 'name: [unclosed',
      'news/a.md': 'Kein Kopfbereich\n',
    });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues.find((i) => i.file === 'venues/halle.yaml')?.message).toMatch(
      /^YAML-Fehler/,
    );
    expect(result.issues).toContainEqual({
      file: 'news/a.md',
      path: '',
      message: 'Kopfbereich mit --- fehlt',
    });
  });

  it('checks the Markdown body against the subset', async () => {
    const dir = await writeTree({
      'news/a.md': '---\ntitle: A\ndate: 2026-11-01\n---\n[x](http://example.org)\n',
    });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues[0]).toMatchObject({ file: 'news/a.md', path: 'body' });
  });

  it('rejects media files with unsupported names or types', async () => {
    const dir = await writeTree({ 'media/run.sh': 'echo', 'media/Foto 1.jpg': 'x' });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues.map((i) => i.file).toSorted()).toEqual([
      'media/Foto 1.jpg',
      'media/run.sh',
    ]);
  });

  it('formats issues as one line each', () => {
    expect(
      formatIssues([
        { file: 'venues/a.yaml', path: 'city', message: 'Ort fehlt' },
        { file: 'scripts', path: '', message: 'Unbekannt' },
      ]),
    ).toBe('venues/a.yaml → city: Ort fehlt\nscripts: Unbekannt');
  });
});
