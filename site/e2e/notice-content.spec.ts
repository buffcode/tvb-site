import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

const TITLE = 'Vereinsheim geschlossen';

test.describe('Globaler Hinweis mit der Standard-Startseite', () => {
  test('steht unter dem Hero, die h1 bleibt die erste Überschrift', async ({ page }) => {
    await page.goto('/');
    const headings = normalize(await page.locator('main :is(h1, h2)').allTextContents());
    expect(headings[0]).toBe('Handball in Biefang seit 1912');
    expect(headings.indexOf(TITLE)).toBeGreaterThan(0);
    const alert = page.locator('section.dp-alert', {
      has: page.getByRole('heading', { name: TITLE }),
    });
    await expect(alert).toHaveClass(/dp-alert--warning/);
    await expect(alert.locator('strong')).toHaveText('bis auf Weiteres');
    const afterHero = await alert.evaluate(
      (element) =>
        (document.querySelector('section.hero')?.compareDocumentPosition(element) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(afterHero).not.toBe(0);
  });

  test('erscheint auch auf Mannschafts- und Abteilungsseiten', async ({ page }) => {
    for (const path of ['/mannschaften/damen-1/', '/abteilungen/tischtennis/']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
    }
  });

  for (const [name, width] of [
    ['Desktop', 1440],
    ['Mobil', 390],
  ] as const) {
    test(`${name}: keine Barrierefreiheitsfehler`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expectNoViolations(page);
    });
  }
});

function normalize(texts: string[]): string[] {
  return texts.map((text) => text.replaceAll(/\s+/g, ' ').trim());
}
