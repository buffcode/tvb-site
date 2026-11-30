import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** [path, expected level-1 heading]. Later tasks append rows. */
export const routes: [string, string][] = [
  ['/', 'TV Biefang 1912 e.V.'],
  ['/impressum/', 'Impressum'],
  ['/datenschutz/', 'Datenschutz'],
  ['/praevention/', 'Prävention'],
  ['/geschichte/', 'Geschichte'],
];

for (const [path, heading] of routes) {
  test(`${path} zeigt "${heading}" ohne Barrierefreiheitsfehler`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    // WCAG tags only; best-practice rules belong to the CI baseline gate (sub-project 3).
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    ).toEqual([]);
  });
}

test('Fußzeile verlinkt Prävention, Impressum und Datenschutz', async ({ page }) => {
  await page.goto('/');
  const footer = page.getByRole('navigation', { name: 'Rechtliches und Hilfe' });
  await expect(
    footer.getByRole('link', { name: 'Prävention und Ansprechpersonen' }),
  ).toHaveAttribute('href', '/praevention/');
  await expect(footer.getByRole('link', { name: 'Impressum' })).toHaveAttribute(
    'href',
    '/impressum/',
  );
  await expect(footer.getByRole('link', { name: 'Datenschutz' })).toHaveAttribute(
    'href',
    '/datenschutz/',
  );
});

test('Markdown wird ohne rohes HTML gerendert', async ({ page }) => {
  await page.goto('/geschichte/');
  await expect(page.locator('main strong')).toHaveText('1912');
});
