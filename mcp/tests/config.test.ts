import { describe, expect, it } from 'vitest';
import { loadConfig, parseEditor } from '../src/config.ts';
import { slugify } from '../src/slug.ts';

describe('slugify', () => {
  it('transliterates umlauts and collapses separators', () => {
    expect(slugify('Größter Sieg: 1. Damen!')).toBe('groesster-sieg-1-damen');
  });
  it('strips accents and trims to the maximum length without a trailing dash', () => {
    expect(slugify('Café  Élan')).toBe('cafe-elan');
    expect(slugify('abc def', 4)).toBe('abc');
  });
});

describe('parseEditor', () => {
  it('splits name and email and derives the slug', () => {
    expect(parseEditor('Erika Muster <erika@example.org>')).toEqual({
      name: 'Erika Muster',
      email: 'erika@example.org',
      slug: 'erika-muster',
    });
  });
  it('rejects a missing or malformed value', () => {
    expect(() => parseEditor(undefined)).toThrow('TVB_EDITOR fehlt');
    expect(() => parseEditor('Erika')).toThrow('TVB_EDITOR');
  });
});

describe('loadConfig', () => {
  it('uses TVB_POC_DIR and the fixed local URLs', () => {
    const config = loadConfig({ TVB_EDITOR: 'Erika <e@example.org>', TVB_POC_DIR: '/tmp/x' });
    expect(config.pocDir).toBe('/tmp/x');
    expect(config.previewUrl).toBe('http://127.0.0.1:4411/');
    expect(config.liveUrl).toBe('http://127.0.0.1:4410/');
    expect(config.uploadUrl).toBe('http://127.0.0.1:4412/u/');
  });
  it('defaults the poc directory to .poc in the repository root', () => {
    const config = loadConfig({ TVB_EDITOR: 'Erika <e@example.org>' });
    expect(config.pocDir.endsWith('/.poc')).toBe(true);
  });
});

describe('loadConfig with Pages', () => {
  it('links to the Pages production and the editor preview', () => {
    const config = loadConfig({
      TVB_EDITOR: 'Erika Muster <e@example.org>',
      TVB_PAGES_HOST: 'tvb-site.pages.dev',
      TVB_CONTENT_REMOTE: 'git@github.com:example/tvb-content.git',
    });
    expect(config.liveUrl).toBe('https://tvb-site.pages.dev/');
    expect(config.previewUrl).toBe('https://draft-erika-muster.tvb-site.pages.dev/');
    expect(config.contentRemote).toBe('git@github.com:example/tvb-content.git');
    expect(config.uploadUrl).toBe('http://127.0.0.1:4412/u/');
  });
  it('keeps the local addresses without TVB_PAGES_HOST', () => {
    const config = loadConfig({ TVB_EDITOR: 'Erika <e@example.org>' });
    expect(config.liveUrl).toBe('http://127.0.0.1:4410/');
    expect(config.contentRemote).toBeUndefined();
  });
  it('rejects TVB_PAGES_HOST without TVB_CONTENT_REMOTE', () => {
    expect(() =>
      loadConfig({ TVB_EDITOR: 'Erika <e@example.org>', TVB_PAGES_HOST: 'tvb-site.pages.dev' }),
    ).toThrow(
      'TVB_PAGES_HOST braucht TVB_CONTENT_REMOTE (sonst aktualisiert sich die Online-Vorschau nie).',
    );
  });
});
