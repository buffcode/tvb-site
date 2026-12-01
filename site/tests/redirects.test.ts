import { describe, expect, it } from 'vitest';
import { renderRedirects } from '../src/lib/redirects.ts';

describe('renderRedirects', () => {
  it('writes one 301 line per redirect in Cloudflare Pages format', () => {
    expect(
      renderRedirects([
        { from: '/alt/', to: '/neu/' },
        { from: '/a', to: 'https://example.org/x' },
      ]),
    ).toBe('/alt/ /neu/ 301\n/a https://example.org/x 301\n');
  });

  it('writes nothing for an empty list', () => {
    expect(renderRedirects([])).toBe('');
  });
});
