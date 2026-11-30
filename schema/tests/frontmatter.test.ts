import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../src/frontmatter.ts';

describe('splitFrontmatter', () => {
  it('splits frontmatter from body', () => {
    expect(splitFrontmatter('---\ntitle: A\n---\nText\n')).toEqual({
      frontmatter: 'title: A',
      body: 'Text\n',
    });
  });

  it('handles CRLF line endings and an empty body', () => {
    expect(splitFrontmatter('---\r\ntitle: A\r\n---\r\n')).toEqual({
      frontmatter: 'title: A',
      body: '',
    });
  });

  it('returns null without leading frontmatter', () => {
    expect(splitFrontmatter('Text\n---\ntitle: A\n---\n')).toBeNull();
  });
});
