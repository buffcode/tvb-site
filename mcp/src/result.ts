export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface ToolResult {
  [key: string]: unknown;
  content: ToolContent[];
  isError?: true;
}

export function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text }] };
}

export function fail(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** The text of the first content part, or '' when it is not text. */
export function resultText(result: { content: ToolContent[] }): string {
  const first = result.content[0];
  return first?.type === 'text' ? first.text : '';
}

/** `result` with `note` as an extra line of its first text part. */
export function withNote(result: ToolResult, note: string | undefined): ToolResult {
  const first = result.content[0];
  if (!note || first?.type !== 'text') return result;
  return {
    ...result,
    content: [{ type: 'text', text: `${first.text}\n${note}` }, ...result.content.slice(1)],
  };
}
