import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from '../context.ts';
import { createSerial } from '../serial.ts';
import { fail, type ToolResult } from '../result.ts';
import { discardDraft, getPreview, publishDraft } from './draft.ts';
import { getContent, getContentShape, listContent, listContentShape } from './read.ts';
import { saveEvent, saveEventShape, type SaveEventInput } from './save-event.ts';
import { saveNews, saveNewsShape } from './save-news.ts';
import { saveTeam, saveTeamShape, type SaveTeamInput } from './save-team.ts';
import { requestUpload } from './upload.ts';

/** All tool calls share one queue so two calls never touch git or the worktree at once. */
const serial = createSerial();

function guarded(run: () => Promise<ToolResult>): Promise<ToolResult> {
  return serial.run(async () => {
    try {
      return await run();
    } catch (error) {
      process.stderr.write(`tool error: ${String(error)}\n`);
      return fail('Unerwarteter Fehler. Es wurde nichts geändert.');
    }
  });
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
  const destructive = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

  server.registerTool(
    'list_content',
    {
      title: 'Inhalte auflisten',
      description: 'Listet die Einträge einer Inhaltsart mit ID und Titel.',
      inputSchema: listContentShape,
      annotations: read,
    },
    (input) => guarded(() => listContent(ctx, input)),
  );
  server.registerTool(
    'get_content',
    {
      title: 'Inhalt lesen',
      description: 'Zeigt einen Eintrag vollständig, so wie er gespeichert ist.',
      inputSchema: getContentShape,
      annotations: read,
    },
    (input) => guarded(() => getContent(ctx, input)),
  );
  server.registerTool(
    'save_news',
    {
      title: 'Beitrag speichern',
      description:
        'Legt einen Beitrag für "Aktuelles" an oder ersetzt ihn vollständig (mit id). Vor dem Ersetzen get_content lesen.',
      inputSchema: saveNewsShape,
      annotations: write,
    },
    (input) => guarded(() => saveNews(ctx, input)),
  );
  server.registerTool(
    'save_event',
    {
      title: 'Termin speichern',
      description:
        'Legt einen Termin an (ohne id) oder ändert einen bestehenden (mit id). Beim Ändern bleiben nicht genannte Felder erhalten; Listen werden ganz ersetzt.',
      inputSchema: saveEventShape,
      annotations: write,
    },
    (input) => guarded(() => saveEvent(ctx, input as SaveEventInput)),
  );
  server.registerTool(
    'save_team',
    {
      title: 'Mannschaft ändern',
      description:
        'Legt eine Mannschaft an (ohne id) oder ändert eine bestehende (mit id), z. B. Trainingszeiten (trainingSlots), Trainer oder Liga. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: saveTeamShape,
      annotations: write,
    },
    (input) => guarded(() => saveTeam(ctx, input as SaveTeamInput)),
  );
  server.registerTool(
    'request_upload',
    {
      title: 'Foto-Upload anfordern',
      description: 'Erzeugt einen Link zur Upload-Seite für ein Foto. Gilt 30 Minuten.',
      annotations: write,
    },
    () => guarded(() => requestUpload(ctx)),
  );
  server.registerTool(
    'get_preview',
    {
      title: 'Vorschau anzeigen',
      description: 'Zeigt den Link zur Vorschau, ob sie aktuell ist, und die offenen Änderungen.',
      annotations: read,
    },
    () => guarded(() => getPreview(ctx)),
  );
  server.registerTool(
    'publish_draft',
    {
      title: 'Entwurf veröffentlichen',
      description:
        'Übernimmt alle Änderungen des Entwurfs auf die Live-Seite. Nur nach ausdrücklicher Zustimmung der Person.',
      annotations: destructive,
    },
    () => guarded(() => publishDraft(ctx)),
  );
  server.registerTool(
    'discard_draft',
    {
      title: 'Entwurf verwerfen',
      description: 'Verwirft alle noch nicht veröffentlichten Änderungen.',
      annotations: destructive,
    },
    () => guarded(() => discardDraft(ctx)),
  );
}
