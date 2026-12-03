import { describe, expect, it } from 'vitest';
import { renderHeaders } from '../src/lib/headers.ts';
import { isNoindexBuild, siteUrl } from '../src/lib/site.ts';

describe('siteUrl', () => {
  it('defaults to the club domain', () => {
    expect(siteUrl({})).toBe('https://www.tvbiefang1912.de');
    expect(siteUrl({ SITE_URL: '  ' })).toBe('https://www.tvbiefang1912.de');
  });
  it('takes the origin of SITE_URL', () => {
    expect(siteUrl({ SITE_URL: 'https://draft-erika.tvb-site.pages.dev/' })).toBe(
      'https://draft-erika.tvb-site.pages.dev',
    );
  });
  it('refuses anything but an https URL', () => {
    expect(() => siteUrl({ SITE_URL: 'http://tvb-site.pages.dev' })).toThrow('https://');
    expect(() => siteUrl({ SITE_URL: 'kein url' })).toThrow(
      'SITE_URL ist keine gültige Adresse: kein url',
    );
  });
});

describe('noindex', () => {
  it('is on only for SITE_NOINDEX=1', () => {
    expect(isNoindexBuild({ SITE_NOINDEX: '1' })).toBe(true);
    expect(isNoindexBuild({ SITE_NOINDEX: '0' })).toBe(false);
    expect(isNoindexBuild({})).toBe(false);
  });
  it('renders a robots header for every path, or nothing', () => {
    expect(renderHeaders(true)).toBe('/*\n  X-Robots-Tag: noindex\n');
    expect(renderHeaders(false)).toBe('');
  });
});
