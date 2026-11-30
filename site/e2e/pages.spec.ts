import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** [path, expected level-1 heading]. Later tasks append rows. */
export const routes: [string, string][] = [
  ['/', 'TV Biefang 1912 e.V.'],
  ['/impressum/', 'Impressum'],
  ['/datenschutz/', 'Datenschutz'],
  ['/praevention/', 'Prävention'],
  ['/geschichte/', 'Geschichte'],
  ['/mannschaften/', 'Mannschaften'],
  ['/mannschaften/damen-1/', '1. Damen'],
  ['/mannschaften/kiga/', 'KiGa-Liga'],
  ['/abteilungen/', 'Abteilungen'],
  ['/abteilungen/tischtennis/', 'Tischtennis'],
  ['/trainingszeiten/', 'Trainingszeiten'],
  ['/trainer/', 'Trainerinnen und Trainer'],
  ['/jugend/altersklassen/', 'Altersklassen'],
  ['/verein/vorstand/', 'Vorstand'],
  ['/verein/beitraege/', 'Beiträge'],
  ['/kontakt/', 'Kontakt'],
  ['/hallen/', 'Hallen und Orte'],
  ['/downloads/', 'Downloads'],
  ['/sponsoren/', 'Sponsoren'],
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

test('Mannschaftsseite zeigt Liga, Trainer und Trainingszeiten', async ({ page }) => {
  await page.goto('/mannschaften/damen-1/');
  await expect(page.getByText('Regionalliga')).toBeVisible();
  await expect(page.getByText('Max Mustermann')).toBeVisible();
  await expect(
    page.getByRole('row', { name: /Dienstag.*20:30.*22:00.*Sporthalle Beispiel/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Tabelle und Spielplan auf nuLiga' }),
  ).toHaveAttribute('href', 'https://hnr-handball.liga.nu/');
});

test('Jugendmannschaft zeigt Jahrgänge, offene Trainerstelle und kein Spielbetrieb', async ({
  page,
}) => {
  await page.goto('/mannschaften/wd-jugend/');
  await expect(page.getByText('Jahrgänge 2013 und 2014')).toBeVisible();
  await expect(page.getByText('noch offen')).toBeVisible();
  await page.goto('/mannschaften/kiga/');
  await expect(page.getByText('Kein Spielbetrieb')).toBeVisible();
});

test('Trainingszeiten fassen Mannschaften und Abteilungen zusammen', async ({ page }) => {
  await page.goto('/trainingszeiten/');
  const rows = page.getByRole('row');
  await expect(rows.nth(1)).toContainText('Montag');
  await expect(rows.nth(1)).toContainText('Tischtennis');
});

test('Abteilung zeigt Aufnahmestopp und Leitung', async ({ page }) => {
  await page.goto('/abteilungen/tischtennis/');
  await expect(
    page.getByText('Die Gruppe ist voll. Bitte vorher Kontakt aufnehmen.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'tischtennis@tvbiefang1912.de' })).toBeVisible();
});

test('Altersklassen zeigen die Jahrgänge der aktuellen Saison', async ({ page }) => {
  await page.goto('/jugend/altersklassen/');
  await expect(page.getByRole('row', { name: /D-Jugend.*2013.*2014/ })).toBeVisible();
});

test('Vorstand zeigt Ämter, Personen und Amtszeit', async ({ page }) => {
  await page.goto('/verein/vorstand/');
  await expect(
    page.getByRole('row', { name: /1\. Vorsitzende.*Erika Mustermann.*2027/ }),
  ).toBeVisible();
});

test('Kontakt listet nur Rollen-Mailadressen', async ({ page }) => {
  await page.goto('/kontakt/');
  await expect(page.getByRole('link', { name: 'kummerkasten@tvbiefang1912.de' })).toHaveAttribute(
    'href',
    'mailto:kummerkasten@tvbiefang1912.de',
  );
  await expect(page.getByRole('link', { name: 'jugend@tvbiefang1912.de' })).toBeVisible();
});

test('Beiträge werden als Euro-Beträge je Zeitraum gezeigt', async ({ page }) => {
  await page.goto('/verein/beitraege/');
  await expect(page.getByRole('row', { name: /Erwachsene.*45,00\s€.*Quartal/ })).toBeVisible();
});

test('Downloads verlinken die Dateien aus media', async ({ page, request }) => {
  await page.goto('/downloads/');
  const link = page.getByRole('link', { name: 'Eintrittserklärung (2026)' });
  await expect(link).toHaveAttribute('href', '/media/eintrittserklaerung.pdf');
  expect((await request.get('/media/eintrittserklaerung.pdf')).status()).toBe(200);
});

test('Sponsoren zeigen Logo mit Namen als Alternativtext', async ({ page }) => {
  await page.goto('/sponsoren/');
  await expect(page.getByRole('img', { name: 'Beispiel GmbH' })).toBeVisible();
});
