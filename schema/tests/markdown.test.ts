import { describe, expect, it } from 'vitest';
import { checkMarkdown, markdownSchema, renderMarkdown } from '../src/markdown.ts';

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
