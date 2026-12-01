import MarkdownIt from 'markdown-it';
import { z } from 'zod';

// The "zero" preset disables all syntax; we enable only the allowed subset.
// Everything else (HTML, images, code, tables) stays plain, escaped text.
const md = new MarkdownIt('zero', { html: false, linkify: false, typographer: false }).enable([
  'heading',
  'list',
  'link',
  'emphasis',
  'newline',
]);

type Tokens = ReturnType<typeof md.parse>;

export function isAllowedHref(href: string): boolean {
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    return new URL(href).protocol === 'https:';
  } catch {
    return false;
  }
}

// A tag name directly after "<" (or "</"), then attributes or the end of the tag; or a comment.
// A lone "<" ("3 < 5") and autolinks ("<https://...>") do not match.
const RAW_HTML = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<!--/;

export function checkMarkdown(text: string): string[] {
  const issues: string[] = [];
  if (RAW_HTML.test(text)) {
    issues.push('HTML ist nicht erlaubt. Nutze **fett**, *kursiv*, Listen und ## Überschriften.');
  }
  const visit = (tokens: Tokens): void => {
    for (const token of tokens) {
      if (token.type === 'heading_open' && !['h2', 'h3', 'h4'].includes(token.tag)) {
        issues.push(`Überschrift ${token.markup} nicht erlaubt, bitte ## bis #### verwenden`);
      }
      if (token.type === 'link_open') {
        const href = String(token.attrGet('href') ?? '');
        if (!isAllowedHref(href)) {
          issues.push(`Link nicht erlaubt: ${href} (nur https:// oder interne Pfade mit /)`);
        }
      }
      if (token.children) visit(token.children);
    }
  };
  visit(md.parse(text, {}));
  return issues;
}

export function renderMarkdown(text: string): string {
  return md.render(text);
}

export const markdownSchema = z
  .string()
  .max(20_000, 'Text ist zu lang')
  .superRefine((value, ctx) => {
    for (const message of checkMarkdown(value)) ctx.addIssue({ code: 'custom', message });
  });
