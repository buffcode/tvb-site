import type { ContentIssue, ContentStore } from './registry.ts';

export function checkReferences(_store: ContentStore): ContentIssue[] {
  return [];
}

export function checkRequiredPages(_store: ContentStore): ContentIssue[] {
  return [];
}
