import { describe, expect, it } from 'vitest';
import {
  checkMarkdown,
  markdownAccessibility,
  markdownSchema,
  renderMarkdown,
} from '../src/markdown.ts';

describe('markdown subset', () => {
  it('renders headings, lists, links and emphasis', () => {
    const html = renderMarkdown(
      '## Training\n\n- **Dienstag** und *Donnerstag*\n- [nuLiga](https://hnr-handball.liga.nu/)',
    );
    expect(html).toContain('<h2>Training</h2>');
    expect(html).toContain('<strong>Dienstag</strong>');
    expect(html).toContain('<em>Donnerstag</em>');
    expect(html).toContain('<a href="https://hnr-handball.liga.nu/">nuLiga</a>');
  });

  it('escapes raw HTML instead of rendering it', () => {
    const html = renderMarkdown('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('allows HTML inside inline code and fenced code blocks', () => {
    expect(checkMarkdown('Zeilenumbruch mit `<br>` geht nicht.')).toEqual([]);
    expect(checkMarkdown('Mit ``a `<b>` c`` geschachtelt')).toEqual([]);
    expect(checkMarkdown('```\n<div>Beispiel</div>\n```\nDanach Text.')).toEqual([]);
    expect(checkMarkdown('~~~html\n<p>x</p>\n~~~')).toEqual([]);
  });

  it('still refuses raw HTML next to inline code or after an unclosed backtick', () => {
    const html = 'HTML ist nicht erlaubt. Nutze **fett**, *kursiv*, Listen und ## Überschriften.';
    expect(checkMarkdown('Text<br>mehr')).toEqual([html]);
    expect(checkMarkdown('`a` <br> `b`')).toEqual([html]);
    expect(checkMarkdown('offen ` <br>')).toEqual([html]);
    expect(checkMarkdown('a `x\n\n<br> y` b')).toEqual([html]);
    expect(checkMarkdown('a `x\n<br> y` b')).toEqual([]);
    expect(checkMarkdown('```\ncode\n```\n<br>')).toEqual([html]);
  });

  it('does not render images or javascript links', () => {
    expect(renderMarkdown('![Bild](https://example.org/a.png)')).not.toContain('<img');
    expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('href="javascript');
  });

  it('accepts https and site-relative links', () => {
    expect(checkMarkdown('[a](https://example.org) [b](/kontakt/)')).toEqual([]);
  });

  it('reports http and protocol-relative links', () => {
    expect(checkMarkdown('[a](http://example.org)')).toEqual([
      'Link nicht erlaubt: http://example.org (nur https:// oder interne Pfade mit /)',
    ]);
    expect(checkMarkdown('[a](//example.org)')).toHaveLength(1);
  });

  it('reports level-1 headings', () => {
    expect(checkMarkdown('# Titel')).toEqual([
      'Überschrift # nicht erlaubt, bitte ## bis #### verwenden',
    ]);
  });

  it('exposes issues through the zod schema', () => {
    const result = markdownSchema.safeParse('[a](http://example.org)');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('Link nicht erlaubt');
  });

  it('neutralizes data: links', () => {
    expect(checkMarkdown('[x](data:text/html,abc)')).toEqual([]);
    expect(renderMarkdown('[x](data:text/html,abc)')).not.toContain('href="data:');
  });

  it('reports headings deeper than level 4', () => {
    expect(checkMarkdown('##### Klein')).toHaveLength(1);
  });

  it('accepts a valid body through the zod schema', () => {
    expect(markdownSchema.safeParse('## Titel\n\n- [a](/kontakt/)').success).toBe(true);
  });

  it('rejects raw HTML tags and comments with a hint to the allowed syntax', () => {
    const message =
      'HTML ist nicht erlaubt. Nutze **fett**, *kursiv*, Listen und ## Überschriften.';
    for (const text of [
      '<b>fett</b>',
      'Text <br> Text',
      '<br/>',
      '<a href="https://example.org">x</a>',
      '</div>',
      '<!-- Kommentar -->',
      '## Titel\n\n<script>alert(1)</script>',
    ]) {
      expect(checkMarkdown(text), text).toEqual([message]);
    }
  });

  it('allows a lone < and angle brackets that are no tags', () => {
    for (const text of ['3 < 5', 'a <3 b', 'x <https://example.org> y', '5 < 6 und 7 > 2']) {
      expect(checkMarkdown(text), text).toEqual([]);
    }
  });
});

describe('markdownAccessibility', () => {
  it('finds nothing in clean text', () => {
    expect(
      markdownAccessibility(
        '## Training\n\nMehr im [Anmeldeformular](/mitglied-werden/).\n\n### Halle\n\n#### Anfahrt\n\n## Kontakt',
      ),
    ).toEqual([]);
  });

  it('reports empty headings', () => {
    expect(markdownAccessibility('## Training\n\n###\n\nText')).toEqual([
      'Leere Überschrift (###): Text ergänzen oder die Zeile entfernen',
    ]);
  });

  it('reports headings that skip a level, counting the page title as level 1', () => {
    expect(markdownAccessibility('### Training')).toEqual([
      'Überschrift „Training“ (###) überspringt eine Ebene: auf den Seitentitel folgt ##, nicht ###',
    ]);
    expect(
      markdownAccessibility('## Training\n\n#### Halle\n\n## Kontakt\n\n### Vorstand'),
    ).toEqual(['Überschrift „Halle“ (####) überspringt eine Ebene: auf ## folgt höchstens ###']);
  });

  it('reports links whose text is a bare address, a generic phrase, empty or too long', () => {
    expect(
      markdownAccessibility(
        '[https://www.example.org/anmeldung](https://www.example.org/anmeldung)',
      ),
    ).toEqual([
      'Linktext „https://www.example.org/anmeldung“ ist nur die Adresse: einen Text wählen, der das Ziel nennt, z. B. „Anmeldeformular“',
    ]);
    expect(
      markdownAccessibility(
        'Infos [hier](/kontakt/) und [Klicken Sie hier](/kontakt/), [mehr](/a/), [Link](/b/)',
      ),
    ).toEqual(
      ['hier', 'Klicken Sie hier', 'mehr', 'Link'].map(
        (text) =>
          `Linktext „${text}“ sagt nicht, wohin der Link führt: das Ziel nennen, z. B. „Kontaktseite“`,
      ),
    );
    expect(markdownAccessibility('[](/kontakt/)')).toEqual([
      'Link ohne Text (/kontakt/): einen Linktext ergänzen',
    ]);
    const long = 'a'.repeat(101);
    expect(markdownAccessibility(`[${long}](/kontakt/)`)).toEqual([
      `Linktext „${long.slice(0, 40)}…“ hat 101 Zeichen: auf höchstens 100 kürzen`,
    ]);
    expect(markdownAccessibility(`[${'a'.repeat(100)}](/kontakt/)`)).toEqual([]);
    expect(markdownAccessibility('[Mehr zum Turnier](/jugendturnier/)')).toEqual([]);
  });

  it('reports every image, with or without alt text, because the site does not show them', () => {
    expect(
      markdownAccessibility(
        'Vorher\n\n![](https://example.org/bild.jpg)\n\n![Halle von außen](/media/halle.jpg)',
      ),
    ).toEqual([
      'Bild ohne Bildbeschreibung (https://example.org/bild.jpg): Bilder im Text zeigt die Website nicht an. Das Bild entfernen und als Foto (image oder gallery) mit Bildbeschreibung alt speichern',
      'Bild „Halle von außen“ (/media/halle.jpg): Bilder im Text zeigt die Website nicht an. Das Bild entfernen und als Foto (image oder gallery) mit Bildbeschreibung alt speichern',
    ]);
  });

  it('reads backticks and fences as text, as the site renders them', () => {
    expect(markdownAccessibility('Siehe [`Anmeldeformular`](/mitglied-werden/)')).toEqual([]);
    expect(markdownAccessibility('```\n### Training\n```')).toEqual([
      'Überschrift „Training“ (###) überspringt eine Ebene: auf den Seitentitel folgt ##, nicht ###',
    ]);
  });

  it('reports link texts that are only a domain', () => {
    expect(markdownAccessibility('[tvbiefang1912.de](https://www.tvbiefang1912.de/)')).toEqual([
      'Linktext „tvbiefang1912.de“ ist nur die Adresse: einen Text wählen, der das Ziel nennt, z. B. „Anmeldeformular“',
    ]);
    expect(markdownAccessibility('[z. B. Anmeldung](/a/) und [Abs. 2](/b/)')).toEqual([]);
  });

  it('starts the heading levels below the heading the site puts above the text', () => {
    expect(markdownAccessibility('### Anfahrt', 2)).toEqual([]);
    expect(markdownAccessibility('## Anfahrt', 2)).toEqual([]);
    expect(markdownAccessibility('#### Anfahrt', 2)).toEqual([
      'Überschrift „Anfahrt“ (####) überspringt eine Ebene: auf die Überschrift darüber (##) folgt ###, nicht ####',
    ]);
  });
});
