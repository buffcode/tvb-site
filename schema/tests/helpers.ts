import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const REQUIRED_PAGE_FILES: Record<string, string> = {
  'pages/impressum.md': '---\ntitle: Impressum\nsection: legal\n---\nAngaben.\n',
  'pages/datenschutz.md': '---\ntitle: Datenschutz\nsection: legal\n---\nAngaben.\n',
  'pages/praevention.md': '---\ntitle: Prävention\nsection: prevention\n---\nAngaben.\n',
};

export async function writeTree(
  files: Record<string, string | Uint8Array>,
  { withRequiredPages = true }: { withRequiredPages?: boolean } = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tvb-content-'));
  const all = { ...(withRequiredPages ? REQUIRED_PAGE_FILES : {}), ...files };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}
