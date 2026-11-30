import { describe, expect, it } from 'vitest';
import { formatIssues, loadContent } from '../src/loader.ts';

describe('content-template', () => {
  it('is valid content', async () => {
    const result = await loadContent('content-template');
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(result.store.teams.map((t) => t.id)).toEqual(['damen-1', 'kiga', 'wd-jugend']);
    expect(result.store.events.map((e) => e.id)).toEqual(['jugendturnier-2026']);
  });
});
