import { resolve } from 'node:path';
import { formatIssues } from '../loader.ts';
import { loadContentFromDir } from '../node.ts';
import { COLLECTION_NAMES } from '../registry.ts';

const dir = resolve(process.argv[2] ?? process.env.CONTENT_DIR ?? 'content-template');
const result = await loadContentFromDir(dir);

if (result.ok) {
  const count = COLLECTION_NAMES.reduce((sum, name) => sum + result.store[name].length, 0);
  console.log(`OK: ${count} Einträge in ${dir}`);
} else {
  console.error(formatIssues(result.issues));
  process.exitCode = 1;
}
