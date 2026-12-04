import { BackendUnavailableError } from './backend.ts';

/** Diagnostics for operators; never content or tokens. stderr in Node (stdout belongs to MCP), console in Workers. */
export function log(message: string): void {
  console.error(message);
}

/** An error for the log: its text, plus the diagnostics of an outage (which never carry secrets). */
export function describeError(error: unknown): string {
  return error instanceof BackendUnavailableError && error.diagnostics
    ? `${String(error)} ${JSON.stringify(error.diagnostics)}`
    : String(error);
}
