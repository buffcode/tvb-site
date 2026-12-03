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

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// A run of backticks, the shortest text up to a run of the same length, as in CommonMark; a code
// span ends with its paragraph, so it never spans a blank line.
const INLINE_CODE = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\1(?!`)/g;

/** The text without fenced code blocks and inline code, where `<br>` is an example, not HTML. */
function withoutCode(text: string): string {
  const kept: string[] = [];
  let fence: string | undefined;
  for (const line of text.split('\n')) {
    if (fence === undefined) {
      const open = FENCE.exec(line)?.[1];
      if (open) fence = open;
      else kept.push(line);
    } else {
      const close = FENCE.exec(line)?.[1];
      if (
        close &&
        close[0] === fence[0] &&
        close.length >= fence.length &&
        !line.trim().slice(close.length).trim()
      )
        fence = undefined;
    }
  }
  return kept.join('\n').replaceAll(INLINE_CODE, '');
}

export function checkMarkdown(text: string): string[] {
  const issues: string[] = [];
  if (RAW_HTML.test(withoutCode(text))) {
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

// The site's subset plus images: the site shows `![alt](src)` as text, the check still finds them.
const accessibilityParser = new MarkdownIt('zero', {
  html: false,
  linkify: false,
  typographer: false,
}).enable(['heading', 'list', 'link', 'emphasis', 'newline', 'image']);

/** Words of link texts that do not say where the link leads („hier“, „Klicken Sie hier“, „mehr“). */
const GENERIC_LINK_WORDS = new Set(['hier', 'mehr', 'klicken', 'klick', 'link', 'sie', 'bitte']);
const MAX_LINK_TEXT = 100;

// A domain such as „tvbiefang1912.de“, with an optional path; „z. B.“ or „Abs. 2“ do not match.
const DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i;

function isBareAddress(text: string, href: string): boolean {
  return text === href || /^(?:https?:\/\/|www\.)\S+$/i.test(text) || DOMAIN.test(text);
}

function isGenericLinkText(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => GENERIC_LINK_WORDS.has(word));
}

function linkTextProblem(text: string, href: string): string | undefined {
  if (!text) return `Link ohne Text (${href}): einen Linktext ergänzen`;
  if (isBareAddress(text, href)) {
    return `Linktext „${text}“ ist nur die Adresse: einen Text wählen, der das Ziel nennt, z. B. „Anmeldeformular“`;
  }
  if (isGenericLinkText(text)) {
    return `Linktext „${text}“ sagt nicht, wohin der Link führt: das Ziel nennen, z. B. „Kontaktseite“`;
  }
  if (text.length > MAX_LINK_TEXT) {
    return `Linktext „${text.slice(0, 40)}…“ hat ${text.length} Zeichen: auf höchstens ${MAX_LINK_TEXT} kürzen`;
  }
  return undefined;
}

const IMAGE_ADVICE =
  'Bilder im Text zeigt die Website nicht an. Das Bild entfernen und als Foto (image oder gallery) mit Bildbeschreibung alt speichern';

function skipMessage(
  content: string,
  markup: string,
  level: number,
  parentLevel: number,
  first: boolean,
): string {
  const expected = '#'.repeat(level + 1);
  if (!first) {
    return `Überschrift „${content}“ (${markup}) überspringt eine Ebene: auf ${'#'.repeat(level)} folgt höchstens ${expected}`;
  }
  return parentLevel === 1
    ? `Überschrift „${content}“ (${markup}) überspringt eine Ebene: auf den Seitentitel folgt ${expected}, nicht ${markup}`
    : `Überschrift „${content}“ (${markup}) überspringt eine Ebene: auf die Überschrift darüber (${'#'.repeat(parentLevel)}) folgt ${expected}, nicht ${markup}`;
}

/**
 * Accessibility findings of a Markdown text, in German with what to do: empty headings, headings
 * that skip a level, links whose text is empty, a bare address or domain, a generic phrase or
 * longer than 100 characters, and images (the site does not show them). `parentLevel` is the level
 * of the heading the site puts above the text: 1 (page title) for bodies, 2 inside a section.
 * Backticks and fences are read as text, as the site renders them.
 */
export function markdownAccessibility(text: string, parentLevel = 1): string[] {
  const findings: string[] = [];
  const tokens = accessibilityParser.parse(text, {});
  let level = parentLevel;
  let first = true;
  tokens.forEach((token, index) => {
    if (token.type === 'heading_open') {
      const current = Number(token.tag.slice(1));
      const content = tokens[index + 1]?.content.trim() ?? '';
      if (!content) {
        findings.push(
          `Leere Überschrift (${token.markup}): Text ergänzen oder die Zeile entfernen`,
        );
      } else if (current > level + 1) {
        findings.push(skipMessage(content, token.markup, level, parentLevel, first));
      }
      level = current;
      first = false;
    }
    if (token.type !== 'inline' || !token.children) return;
    let link: { href: string; text: string } | undefined;
    for (const child of token.children) {
      if (child.type === 'link_open') {
        link = { href: String(child.attrGet('href') ?? ''), text: '' };
      } else if (child.type === 'link_close' && link) {
        const problem = linkTextProblem(link.text.trim(), link.href);
        if (problem) findings.push(problem);
        link = undefined;
      } else if (child.type === 'image') {
        const src = String(child.attrGet('src') ?? '');
        const alt = child.content.trim();
        findings.push(
          alt
            ? `Bild „${alt}“ (${src}): ${IMAGE_ADVICE}`
            : `Bild ohne Bildbeschreibung (${src}): ${IMAGE_ADVICE}`,
        );
        if (link) link.text += child.content;
      } else if (link && child.type === 'text') {
        link.text += child.content;
      }
    }
  });
  return findings;
}
