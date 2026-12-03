import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { pagesBranch, pagesTarget, pagesUrl } from '../src/pages.ts';

const run = promisify(execFile);
const CLI = resolve(import.meta.dirname, '../src/cli/pages-target.ts');

describe('pagesBranch', () => {
  it('maps main and draft branches', () => {
    expect(pagesBranch('main')).toBe('main');
    expect(pagesBranch('draft/erika-muster')).toBe('draft-erika-muster');
  });
  it('cuts long names to 28 characters without a trailing dash', () => {
    const branch = pagesBranch('draft/maximilian-mustermann-von-biefang');
    expect(branch).toBe('draft-maximilian-mustermann');
    expect(branch?.length).toBeLessThanOrEqual(28);
  });
  it('refuses other refs', () => {
    for (const ref of ['feature/x', 'draft/', 'draft/Erika', 'draft/a/b', 'mainline']) {
      expect(pagesBranch(ref), ref).toBeUndefined();
    }
  });
});

describe('pagesUrl and pagesTarget', () => {
  it('builds production and preview addresses', () => {
    expect(pagesUrl('tvb-site.pages.dev', 'main')).toBe('https://tvb-site.pages.dev');
    expect(pagesUrl('tvb-site.pages.dev', 'draft-erika')).toBe(
      'https://draft-erika.tvb-site.pages.dev',
    );
  });
  it('marks drafts as preview and noindex, production as configured', () => {
    expect(
      pagesTarget({ ref: 'draft/erika', host: 'tvb-site.pages.dev', productionNoindex: false }),
    ).toEqual({
      branch: 'draft-erika',
      siteUrl: 'https://draft-erika.tvb-site.pages.dev',
      preview: true,
      noindex: true,
    });
    expect(
      pagesTarget({ ref: 'main', host: 'tvb-site.pages.dev', productionNoindex: true }),
    ).toEqual({
      branch: 'main',
      siteUrl: 'https://tvb-site.pages.dev',
      preview: false,
      noindex: true,
    });
    expect(
      pagesTarget({ ref: 'main', host: 'tvb-site.pages.dev', productionNoindex: false })?.noindex,
    ).toBe(false);
    expect(
      pagesTarget({ ref: 'feature/x', host: 'tvb-site.pages.dev', productionNoindex: false }),
    ).toBeUndefined();
  });
});

const noindex = async (...rest: string[]) =>
  (await run('node', [CLI, 'main', 'tvb-site.pages.dev', ...rest])).stdout.match(
    /noindex=(\d)/,
  )?.[1];

describe('pages-target CLI', () => {
  it('prints GitHub output lines', async () => {
    const { stdout } = await run('node', [CLI, 'draft/erika', 'tvb-site.pages.dev', '1']);
    expect(stdout).toBe(
      'branch=draft-erika\nsite_url=https://draft-erika.tvb-site.pages.dev\npreview=1\nnoindex=1\n',
    );
  });
  it('fails for a ref that is not deployed', async () => {
    await expect(run('node', [CLI, 'feature/x', 'tvb-site.pages.dev', '0'])).rejects.toThrow(
      'feature/x',
    );
  });
  it('fails without a host', async () => {
    await expect(run('node', [CLI, 'main', '', '0'])).rejects.toMatchObject({
      code: 1,
      stderr: 'PAGES_HOST fehlt: Repo-Variable PAGES_HOST in tvb-content setzen.\n',
    });
  });
  it('indexes production only when the third argument is exactly 0', async () => {
    expect(await noindex('0')).toBe('0');
    expect(await noindex('1')).toBe('1');
    expect(await noindex('')).toBe('1');
    expect(await noindex('false')).toBe('1');
    expect(await noindex()).toBe('1');
  });
});
