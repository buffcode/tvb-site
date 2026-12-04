/** Diagnostics for operators; never content or tokens. stderr in Node (stdout belongs to MCP), console in Workers. */
export function log(message: string): void {
  console.error(message);
}
