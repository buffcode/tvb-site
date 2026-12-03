import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

const normalize = (texts: string[]): string[] =>
  texts.map((text) => text.replaceAll(/\s+/g, ' ').trim());

const MAIN_ITEMS = ['Handball', 'Termine', 'Verein', 'Vereinsshop (externer Link)'];

test.describe('Menü aus navigation.yaml', () => {
  test('Desktop 1440 px: Einträge und Reihenfolge', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    expect(normalize(await nav.locator('.nl > li > :is(a, button)').allTextContents())).toEqual(
      MAIN_ITEMS,
    );
    expect(normalize(await nav.locator('#sub-0 a').allTextContents())).toEqual([
      'Mannschaften',
      'Probetraining',
      'Geschichte',
    ]);
    expect(normalize(await nav.locator('#sub-2 a').allTextContents())).toEqual([
      'Vorstand',
      'Mitglied werden',
    ]);
    await expect(nav.locator('#sub-0 a', { hasText: 'Probetraining' })).toHaveAttribute(
      'href',
      '/trainingszeiten/#probetraining',
    );
    await expect(nav.getByRole('link', { name: 'Vereinsshop (externer Link)' })).toHaveAttribute(
      'href',
      'https://shop.example.org/',
    );
    await expect(nav.locator('.menu-cta')).toHaveAttribute('href', '/trainingszeiten/');
  });

  test('Mobil 390 px: Menü öffnet, Untermenü zeigt die Einträge', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    await expect(nav.getByRole('button', { name: 'Handball' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Termine' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Vereinsshop (externer Link)' })).toBeVisible();
    await nav.getByRole('button', { name: 'Verein' }).click();
    await expect(nav.getByRole('link', { name: 'Mitglied werden' })).toBeVisible();
    await expectNoViolations(page);
  });

  test('Fußzeile: eigene Links zwischen Prävention und Rechtlichem', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('navigation', { name: 'Rechtliches und Hilfe' });
    expect(normalize(await footer.getByRole('link').allTextContents())).toEqual([
      'Prävention und Ansprechpersonen',
      'Kontakt',
      'Fanshop (externer Link)',
      'Impressum',
      'Datenschutz',
    ]);
    await expect(footer.getByRole('link', { name: 'Impressum' })).toHaveAttribute(
      'href',
      '/impressum/',
    );
    await expect(footer.getByRole('link', { name: 'Kontakt' })).toHaveAttribute(
      'href',
      '/kontakt/',
    );
  });

  test('Verwandte Seiten folgen dem Untermenü', async ({ page }) => {
    await page.goto('/geschichte/');
    const related = page.getByRole('navigation', { name: 'Verwandte Seiten' });
    expect(normalize(await related.locator('.related-name').allTextContents())).toEqual([
      'Mannschaften',
      'Probetraining',
    ]);
  });
});

test.describe('Startseite aus home.yaml', () => {
  test('genau eine h1', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toHaveCount(1);
  });

  test('alle Abschnitte stehen in der festgelegten Reihenfolge', async ({ page }) => {
    await page.goto('/');
    const headings = await page.locator('main section[aria-labelledby]').evaluateAll((sections) =>
      sections.map((section) => {
        const id = section.getAttribute('aria-labelledby') ?? '';
        return document.getElementById(id)?.textContent?.replaceAll(/\s+/g, ' ').trim() ?? '';
      }),
    );
    expect(headings).toEqual([
      'Halle geschlossen',
      'Handball und mehr in Biefang',
      'Saisonstart der 1. Damen',
      'Wer wir sind',
      'Nächste Termine',
      'Aktuelles',
      'Mannschaften',
      'Jugendturnier 2026',
      'Mitmachen',
      'Sponsoren',
    ]);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Handball und mehr in Biefang',
    );
  });

  test('Hinweis außerhalb des Zeitfensters fehlt, der aktive zeigt Markdown', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Abgelaufener Hinweis')).toHaveCount(0);
    await expect(page.locator('.dp-alert--warning strong')).toHaveText('kein');
  });

  test('Schaltflächen, Bilder und Optionen', async ({ page }) => {
    await page.goto('/');
    const hero = page.locator('section.hero');
    await expect(hero.getByRole('link', { name: 'Probetraining' })).toHaveAttribute(
      'href',
      '/trainingszeiten/#probetraining',
    );
    await expect(hero.getByRole('link', { name: 'Vereinsshop (externer Link)' })).toBeVisible();
    await expect(hero.getByRole('img', { name: 'Hände am Handball' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Zweikampf um den Ball' })).toBeVisible();
    await expect(page.getByText('Zweikampf im Training')).toBeVisible();
    // youth only: no senior team in the teams section
    const teams = page.locator('section[aria-labelledby="mannschaften-title"]');
    await expect(teams.getByRole('heading', { name: '1. Damen' })).toHaveCount(0);
    await expect(teams.getByRole('heading', { name: 'KiGa-Liga' })).toBeVisible();
    // news list shows at most two entries
    await expect(page.locator('section[aria-labelledby="aktuelles-title"] article')).toHaveCount(2);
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

const notice = (page: Page, title: string) =>
  page.locator('section.dp-alert').filter({ has: page.getByRole('heading', { name: title }) });

test.describe('Zeitlich begrenzte Hinweise', () => {
  test('Mannschaft: Hinweise ihrer Halle, nicht die anderer Mannschaften', async ({ page }) => {
    await page.goto('/mannschaften/damen-1/');
    await expect(notice(page, 'Sporthalle gesperrt')).toHaveClass(/dp-alert--warning/);
    await expect(notice(page, 'Sporthalle gesperrt').locator('strong')).toHaveText('kein');
    await expect(page.getByText('KiGa-Training fällt aus')).toHaveCount(0);
    await expect(page.getByText('Tischtennis-Turnier')).toHaveCount(0);
    await expect(page.getByText('Abgelaufener Vereinshinweis')).toHaveCount(0);
    await expectNoViolations(page);

    await page.goto('/mannschaften/kiga/');
    await expect(notice(page, 'KiGa-Training fällt aus')).toHaveClass(/dp-alert--info/);
    await expect(page.getByText('Sporthalle gesperrt')).toHaveCount(0);
  });

  test('Abteilung: eigener Hinweis', async ({ page }) => {
    await page.goto('/abteilungen/tischtennis/');
    await expect(notice(page, 'Tischtennis-Turnier')).toBeVisible();
    await expect(page.getByText('Sporthalle gesperrt')).toHaveCount(0);
    await expectNoViolations(page);
  });

  test('Hallen: Hinweis steht in der Karte seiner Halle', async ({ page }) => {
    await page.goto('/hallen/');
    await expect(
      page.locator('#sporthalle-beispiel').getByRole('heading', { name: 'Sporthalle gesperrt' }),
    ).toHaveJSProperty('tagName', 'H3');
    await expect(page.locator('#schule-beispiel section.dp-alert')).toHaveCount(0);
    await expectNoViolations(page);
  });

  test('Trainingszeiten: Hinweise der Hallen über der Tabelle', async ({ page }) => {
    await page.goto('/trainingszeiten/');
    const alert = notice(page, 'Sporthalle gesperrt');
    await expect(alert).toBeVisible();
    const before = await alert.evaluate(
      (element) =>
        (element.compareDocumentPosition(document.getElementById('training-table')!) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    );
    expect(before).toBe(true);
    await expect(page.getByText('KiGa-Training fällt aus')).toHaveCount(0);
    await expectNoViolations(page);
  });

  test('Startseite: abgelaufener globaler Hinweis fehlt', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Abgelaufener Vereinshinweis')).toHaveCount(0);
  });
});
