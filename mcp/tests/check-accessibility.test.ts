import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resultText } from '../src/result.ts';
import { altTextProblem, checkAccessibility } from '../src/tools/check-accessibility.ts';
import { createTestPoc } from './helpers.ts';

async function put(dir: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
}

/** The lines of one entry's group in the answer, from its heading to the next blank line. */
function group(answer: string, heading: string): string {
  const start = answer.indexOf(`${heading}\n`);
  expect(start, `group ${heading} missing in:\n${answer}`).toBeGreaterThanOrEqual(0);
  const end = answer.indexOf('\n\n', start);
  return answer.slice(start, end === -1 ? undefined : end);
}

describe('altTextProblem', () => {
  it('accepts a description of the photo', () => {
    expect(altTextProblem('Kinder spielen mit bunten Bällen', 'media/bunte-baelle.webp')).toBe(
      undefined,
    );
  });

  it('reports a missing or blank alt text', () => {
    expect(altTextProblem(undefined, 'media/a.webp')).toBe('fehlt');
    expect(altTextProblem('   ', 'media/a.webp')).toBe('fehlt');
  });

  it('reports generic words and the file name, with or without extension and case', () => {
    for (const alt of ['Bild', 'foto', 'Image', 'PHOTO', 'Logo', 'Foto.', 'Bild 1', 'Foto 3']) {
      expect(altTextProblem(alt, 'media/a.webp'), alt).toBe(
        `„${alt}“ sagt nicht, was zu sehen ist`,
      );
    }
    for (const alt of ['bunte-baelle', 'bunte-baelle.webp', 'media/bunte-baelle.webp']) {
      expect(altTextProblem(alt, 'media/bunte-baelle.webp'), alt).toBe(
        `„${alt}“ ist nur der Dateiname`,
      );
    }
  });

  it('reports alt texts shorter than 5 characters', () => {
    expect(altTextProblem('Ball', 'media/a.webp')).toBe(
      '„Ball“ ist zu kurz (4 Zeichen, mindestens 5)',
    );
    expect(altTextProblem('Bälle', 'media/a.webp')).toBe(undefined);
  });
});

describe('check_accessibility', () => {
  it('says so when the content has no findings and creates no draft', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await checkAccessibility(ctx);
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toBe(
      'Barrierefreiheit geprüft (Live-Seite): keine Hinweise. Bildbeschreibungen, Überschriften und Linktexte sind in Ordnung.',
    );
    expect(await repo.hasDraft()).toBe(false);
  });

  it('lists findings per entry with the tool that fixes them', async () => {
    const { ctx, contentDir, repo } = await createTestPoc();
    await put(
      contentDir,
      'pages/vereinsheim.md',
      [
        '---',
        'title: Vereinsheim',
        'image:',
        '  file: media/haende-am-ball.webp',
        '  alt: Bild',
        '  caption: Seit 1912 am Ball',
        'gallery:',
        '  - file: media/trainer-pfeife.webp',
        '    alt: Trainer mit Pfeife am Spielfeldrand',
        '  - file: media/zweikampf.webp',
        '---',
        '',
        '### Miete',
        '',
        'Alles [hier](/kontakt/).',
        '',
      ].join('\n'),
    );
    await put(
      contentDir,
      'teams/kiga.yaml',
      [
        'name: KiGa-Liga',
        'gender: mixed',
        'ageClass: kiga',
        'season: 2025/26',
        'matchMode: none',
        'photo:',
        '  file: media/bunte-baelle.webp',
        '  alt: bunte-baelle.webp',
        '',
      ].join('\n'),
    );
    await put(
      contentDir,
      'departments/tischtennis.yaml',
      'name: Tischtennis\ndescription: "Infos unter [https://example.org](https://example.org)."\n',
    );
    await put(
      contentDir,
      'notices/halle.yaml',
      'title: Halle zu\ntext: "##\\n\\nMehr [hier](/hallen/)."\nscope:\n  global: true\n',
    );
    await put(
      contentDir,
      'home.yaml',
      [
        'sections:',
        '  - type: hero',
        '    title: Willkommen',
        '    image:',
        '      file: media/sprungwurf.webp',
        '      alt: Tor',
        '  - type: text-image',
        '    title: Mitmachen',
        '    text: "![](https://example.org/x.jpg)"',
        '    image:',
        '      file: media/zweikampf.webp',
        '      alt: Zwei Spielerinnen im Zweikampf',
        '',
      ].join('\n'),
    );

    const answer = resultText(await checkAccessibility(ctx));
    expect(answer).toMatch(
      /^Barrierefreiheit geprüft \(Live-Seite\): 10 Hinweise in 5 Einträgen\./,
    );

    const page = group(answer, 'Seite „Vereinsheim“ (pages/vereinsheim):');
    expect(page).toContain(
      '- Bild (media/haende-am-ball.webp): Bildbeschreibung „Bild“ sagt nicht, was zu sehen ist.\n  So beheben: save_page mit id „vereinsheim“ und image { file: "media/haende-am-ball.webp", alt: "…", caption: "Seit 1912 am Ball" } aufrufen.',
    );
    expect(page).toContain(
      '- Foto 2 der Galerie (media/zweikampf.webp): Bildbeschreibung fehlt.\n  So beheben: save_page mit id „vereinsheim“ und der ganzen gallery aufrufen (alle Fotos mit file und ihrer caption, siehe get_content), Foto 2 mit neuer Bildbeschreibung alt.',
    );
    expect(page).toContain(
      '- Text: Überschrift „Miete“ (###) überspringt eine Ebene: auf den Seitentitel folgt ##, nicht ###.\n  So beheben: save_page mit id „vereinsheim“ und dem korrigierten text aufrufen (vorher mit get_content lesen).',
    );
    expect(page).toContain('- Text: Linktext „hier“ sagt nicht, wohin der Link führt');
    expect(page).not.toContain('Trainer mit Pfeife');
    expect(answer).toContain(
      'Die Bildbeschreibung sagt kurz, was auf dem Foto zu sehen ist. Weißt du das nicht, frage die Person; erfinde keine.',
    );

    expect(group(answer, 'Mannschaft „KiGa-Liga“ (teams/kiga):')).toContain(
      '- Foto (media/bunte-baelle.webp): Bildbeschreibung „bunte-baelle.webp“ ist nur der Dateiname.\n  So beheben: save_team mit id „kiga“ und photo { file: "media/bunte-baelle.webp", alt: "…" } aufrufen.',
    );
    expect(group(answer, 'Abteilung „Tischtennis“ (departments/tischtennis):')).toContain(
      '- Feld description: Linktext „https://example.org“ ist nur die Adresse',
    );
    const notice = group(answer, 'Hinweis „Halle zu“ (notices/halle):');
    expect(notice).toContain('- Feld text: Leere Überschrift (##)');
    expect(notice).toContain('save_notice mit id „halle“ und dem korrigierten text aufrufen');

    const home = group(answer, 'Startseite (home.yaml):');
    expect(home).toContain(
      '- Abschnitt 1 (hero), Bild (media/sprungwurf.webp): Bildbeschreibung „Tor“ ist zu kurz (3 Zeichen, mindestens 5).\n  So beheben: get_home lesen und save_home mit der ganzen Liste zurückschicken, in Abschnitt 1 image mit { file: "media/sprungwurf.webp", alt: "…" }.',
    );
    expect(home).toContain(
      '- Abschnitt 2 (text-image), Text: Bild ohne Bildbeschreibung (https://example.org/x.jpg)',
    );
    expect(home).toContain('in Abschnitt 2 mit korrigiertem text');
    expect(home).not.toContain('Zwei Spielerinnen');
    expect(await repo.hasDraft()).toBe(false);
  });

  it('checks the draft when one exists and skips archived entries', async () => {
    const { ctx, contentDir, ensureDraft } = await createTestPoc();
    await put(contentDir, 'pages/nur-live.md', '---\ntitle: Nur live\n---\n\n[hier](/a/)\n');
    const draftDir = await ensureDraft();
    await put(draftDir, 'pages/im-entwurf.md', '---\ntitle: Im Entwurf\n---\n\n[mehr](/a/)\n');
    await put(draftDir, 'pages/alt.md', '---\ntitle: Alt\narchived: true\n---\n\n[hier](/a/)\n');

    const answer = resultText(await checkAccessibility(ctx));
    expect(answer).toMatch(/^Barrierefreiheit geprüft \(Entwurf\): 1 Hinweis in 1 Eintrag\./);
    expect(answer).toContain('Seite „Im Entwurf“ (pages/im-entwurf):');
    expect(answer).not.toContain('nur-live');
    expect(answer).not.toContain('pages/alt');
  });

  it('starts the heading levels of field and home texts below the heading the site puts above them', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await put(
      contentDir,
      'departments/tischtennis.yaml',
      'name: Tischtennis\ndescription: "### Training\\n\\nText\\n\\n### Halle\\n\\n##### Anfahrt"\n',
    );
    await put(
      contentDir,
      'home.yaml',
      [
        'sections:',
        '  - type: hero',
        '    title: Willkommen',
        '    text: "### Zu tief"',
        '  - type: join',
        '    title: Mitmachen',
        '    text: "### Probetraining"',
        '    button: { label: Training, target: "area:trainingszeiten" }',
        '',
      ].join('\n'),
    );
    const answer = resultText(await checkAccessibility(ctx));
    expect(answer).toMatch(/: 2 Hinweise in 2 Einträgen\./);
    expect(answer).toContain(
      '- Feld description: Überschrift „Anfahrt“ (#####) überspringt eine Ebene: auf ### folgt höchstens ####.',
    );
    expect(answer).not.toContain('„Training“');
    expect(answer).toContain(
      '- Abschnitt 1 (hero), Text: Überschrift „Zu tief“ (###) überspringt eine Ebene: auf den Seitentitel folgt ##, nicht ###.',
    );
    expect(answer).not.toContain('Probetraining');
  });

  it('skips notices that have ended', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await put(
      contentDir,
      'notices/vorbei.yaml',
      'title: Vorbei\ntext: "[hier](/hallen/)"\nto: 2000-01-01\nscope:\n  global: true\n',
    );
    expect(resultText(await checkAccessibility(ctx))).toContain('keine Hinweise');
  });

  it('says when home.yaml cannot be read instead of skipping it silently', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await put(contentDir, 'home.yaml', 'sections: [\n');
    const answer = resultText(await checkAccessibility(ctx));
    expect(answer).toContain('keine Hinweise');
    expect(answer).toMatch(
      /\nhome\.yaml ist nicht lesbar, die Startseite wurde nicht geprüft: .+\. Mit get_home den Fehler ansehen\.$/,
    );
  });

  it('notes home texts that link to a scheduled post', async () => {
    const { ctx, contentDir } = await createTestPoc();
    await put(
      contentDir,
      'news/2099-12-24-weihnachten.md',
      '---\ntitle: Weihnachten\ndate: 2099-12-24\npublishAt: 2099-12-24\n---\nText\n',
    );
    await put(
      contentDir,
      'home.yaml',
      [
        'sections:',
        '  - type: notice',
        '    title: Bald',
        '    text: "Lies den [Weihnachtsgruß](/aktuelles/2099-12-24-weihnachten/)."',
        '',
      ].join('\n'),
    );
    const answer = resultText(await checkAccessibility(ctx));
    expect(answer).toContain('keine Hinweise');
    expect(answer).toContain(
      'Hinweis: Startseite, Abschnitt 1 (notice) verlinkt auf den geplanten Beitrag 2099-12-24-weihnachten; der Link führt bis 24.12.2099 ins Leere.',
    );
  });
});
