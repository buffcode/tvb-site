import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { AREA_ADDRESSES, FIXED_ADDRESSES, OVERVIEW_ADDRESS } from '@tvb/schema';
import { describe, expect, it } from 'vitest';

const PAGES = join(import.meta.dirname, '..', 'src', 'pages');

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** Whether a static page file builds `address`; dynamic routes such as `[page].astro` do not count. */
async function hasStaticPage(address: string): Promise<boolean> {
  const path = address.split('#')[0]!.replace(/^\/|\/$/g, '');
  const candidates = path === '' ? ['index.astro'] : [`${path}.astro`, `${path}/index.astro`];
  for (const candidate of candidates) if (await exists(join(PAGES, candidate))) return true;
  return false;
}

describe('fixed addresses of the schema', () => {
  const addresses = [
    ...new Set([
      ...FIXED_ADDRESSES,
      ...Object.values(AREA_ADDRESSES),
      ...Object.values(OVERVIEW_ADDRESS),
    ]),
  ];

  it.each(addresses)('%s is a page of the site', async (address) => {
    expect(await hasStaticPage(address)).toBe(true);
  });

  it('does not count a dynamic route as a page', async () => {
    expect(await hasStaticPage('/geschichte/')).toBe(false);
  });
});
