import { describe, expect, it } from 'vitest';
import { formatIssues } from '../src/loader.ts';
import { loadContentFromDir } from '../src/node.ts';

describe('content-template', () => {
  it('is valid content', async () => {
    const result = await loadContentFromDir('content-template');
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(result.store.teams.map((t) => t.id)).toEqual(['damen-1', 'kiga', 'wd-jugend']);
    expect(result.store.events.map((e) => e.id)).toEqual(['jugendturnier-2026']);
  });
});
