import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** [path, expected level-1 heading]. Later tasks append rows. */
export const routes: [string, string][] = [
  ['/', 'Handball in Biefang seit 1912'],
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
  ['/aktuelles/', 'Aktuelles'],
  ['/aktuelles/2026-11-01-saisonstart/', 'Saisonstart der 1. Damen'],
  ['/termine/', 'Termine'],
  ['/termine/jugendturnier-2026/', 'Jugendturnier 2026'],
  ['/jugendturnier/', 'Jugendturnier 2026'],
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

test('Startseite hat genau eine h1', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toHaveCount(1);
});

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

test('Startseite zeigt die neueste Nachricht und das aktuelle Turnier', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Saisonstart der 1. Damen' })).toHaveAttribute(
    'href',
    '/aktuelles/2026-11-01-saisonstart/',
  );
  await expect(page.getByRole('link', { name: 'Jugendturnier 2026' })).toHaveAttribute(
    'href',
    '/jugendturnier/',
  );
});

test('Nachricht zeigt Datum und verlinkt die Mannschaft', async ({ page }) => {
  await page.goto('/aktuelles/2026-11-01-saisonstart/');
  await expect(page.getByText('01.11.2026')).toBeVisible();
  await expect(page.getByRole('link', { name: '1. Damen' }).last()).toHaveAttribute(
    'href',
    '/mannschaften/damen-1/',
  );
});

test('Turnierseite zeigt Termine, Startgeld, Zeitplan, Teilnehmer und Helferliste', async ({
  page,
}) => {
  await page.goto('/jugendturnier/');
  await expect(page.getByText('11.07.2026 bis 12.07.2026')).toBeVisible();
  // Intl puts a non-breaking space before "€", hence \s.
  await expect(page.getByText(/Startgeld je Mannschaft: 25,00\s€/)).toBeVisible();
  await expect(page.getByRole('row', { name: /11\.07\.2026.*09:00.*E-Jugend/ })).toBeVisible();
  await expect(page.getByText('Beispielverein A')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Zur Helferliste' })).toHaveAttribute(
    'href',
    'https://example.org/helferliste',
  );
  await expect(page.getByRole('link', { name: 'Turnierregeln' })).toHaveAttribute(
    'href',
    '/media/turnierregeln.pdf',
  );
});

test('Trainingszeiten lassen sich nach Wochentag filtern', async ({ page }) => {
  await page.goto('/trainingszeiten/');
  const table = page.locator('#training-table tbody tr');
  const total = await table.count();
  await page
    .getByRole('radiogroup', { name: 'Wochentag' })
    .getByText('Di', { exact: true })
    .click();
  const visible = page.locator('#training-table tbody tr:not([hidden])');
  await expect(visible.first()).toContainText('Dienstag');
  for (const row of await visible.all()) await expect(row).toContainText('Dienstag');
  await expect(page.locator('#training-status')).toContainText(`von ${total} Trainingszeiten`);
  await page.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await expect(visible).toHaveCount(total);
});

test('Kontaktformular zählt Zeichen und übernimmt die Rolle der Karte', async ({ page }) => {
  await page.goto('/kontakt/');
  await page.getByLabel('Nachricht').fill('Hallo');
  await expect(page.locator('#form-count')).toHaveText('5 / 1000');
  const card = page.locator('a[data-role="jugend"]').first();
  await card.click();
  await expect(page.getByLabel('Anliegen an')).toHaveValue('jugend');
});

test('Textseite springt über "Auf dieser Seite" zu den Abschnitten', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/geschichte/');
  const toc = page.getByRole('complementary', { name: 'Auf dieser Seite' });
  await toc.getByText('Auf dieser Seite').click();
  await toc.getByRole('link', { name: 'Der Verein heute' }).click();
  await expect(page).toHaveURL(/#der-verein-heute$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Der Verein heute' })).toBeInViewport();
  await expect(page.getByRole('navigation', { name: 'Verwandte Seiten' })).toBeVisible();
});

test('Rechtliche Seiten zeigen ihren Stand, andere Seiten nicht', async ({ page }) => {
  await page.goto('/impressum/');
  await expect(page.locator('.pagehead time')).toHaveText('Stand: 03.12.2026');
  await expect(page.locator('.pagehead time')).toHaveAttribute('datetime', '2026-12-03');
  await page.goto('/datenschutz/');
  await expect(page.locator('.pagehead time')).toHaveText('Stand: 03.12.2026');
  await page.goto('/geschichte/');
  await expect(page.locator('.pagehead time')).toHaveCount(0);
});
