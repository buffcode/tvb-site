export interface OutlineEntry {
  id: string;
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (html: string): string =>
  html.replaceAll(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name] ?? '');

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const slugify = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[äöüß]/g, (char) => UMLAUTS[char] ?? char)
    .normalize('NFKD')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '') || 'abschnitt';

/**
 * Gives every h2 of rendered Markdown a stable id and returns the outline for the
 * "Auf dieser Seite" list. Input is renderer output, so headings carry no attributes.
 */
export function addHeadingAnchors(html: string): { html: string; outline: OutlineEntry[] } {
  const outline: OutlineEntry[] = [];
  const seen = new Map<string, number>();
  const result = html.replaceAll(/<h2>(.*?)<\/h2>/gs, (_, inner: string) => {
    const text = decode(inner.replaceAll(/<[^>]+>/g, '')).trim();
    const base = slugify(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const id = count === 1 ? base : `${base}-${count}`;
    outline.push({ id, text });
    return `<h2 id="${id}">${inner}</h2>`;
  });
  return { html: result, outline };
}
