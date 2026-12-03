import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

const NEWS = '/aktuelles/2026-11-20-turnier-galerie/';
const PAGE = '/vereinsheim/';

test.describe('Fotogalerie und Seitenbild', () => {
  test('Beitrag zeigt die Galerie nach dem Text, jedes Foto verlinkt die größte Variante', async ({
    page,
  }) => {
    await page.goto(NEWS);
    const gallery = page.getByRole('region', { name: 'Fotos' });
    const figures = gallery.locator('figure');
    await expect(figures).toHaveCount(3);
    const first = figures.first();
    const image = first.getByRole('img', { name: 'Zwei Spielerinnen im Zweikampf am Kreis' });
    await expect(image).toHaveAttribute('loading', 'lazy');
    await expect(image).toHaveAttribute('srcset', /\/media\/w1200\/zweikampf\.webp 1200w/);
    await expect(first.locator('figcaption')).toHaveText('Spannende Zweikämpfe am Kreis');
    await expect(first.getByRole('link')).toHaveAttribute('href', '/media/w1200/zweikampf.webp');
    await expect(figures.nth(1).locator('figcaption')).toHaveCount(0);
    const afterText = await gallery.evaluate(
      (element) =>
        (document.querySelector('.prose')?.compareDocumentPosition(element) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(afterText).not.toBe(0);
    const response = await page.request.get('/media/w1200/zweikampf.webp');
    expect(response.ok()).toBe(true);
  });

  test('Seite zeigt Bild unter dem Titel und die Galerie', async ({ page }) => {
    await page.goto(PAGE);
    const article = page.locator('article');
    await expect(
      article
        .locator('figure.photo')
        .getByRole('img', { name: 'Hände greifen nach einem Handball' }),
    ).toBeVisible();
    await expect(article.locator('figure.photo figcaption')).toHaveText('Seit 1912 am Ball');
    await expect(page.getByRole('region', { name: 'Fotos' }).locator('figure')).toHaveCount(2);
  });

  for (const [name, width] of [
    ['Desktop', 1440],
    ['Mobil', 390],
  ] as const) {
    test(`${name}: keine Barrierefreiheitsfehler`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of [NEWS, PAGE]) {
        await page.goto(path);
        await expectNoViolations(page);
      }
    });
  }
});
