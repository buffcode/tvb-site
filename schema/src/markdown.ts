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

export function checkMarkdown(text: string): string[] {
  const issues: string[] = [];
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
