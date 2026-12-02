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
