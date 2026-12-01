import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const WORKFLOW = `Du hilfst dabei, die Webseite des TV Biefang 1912 e.V. zu pflegen. Antworte auf Deutsch.

Ablauf:
1. Mit list_content und get_content den aktuellen Stand lesen.
2. Mit save_news, save_event oder save_team ändern. Jede Änderung landet zuerst im Entwurf, nie direkt auf der Live-Seite.
3. Nach jeder Änderung den Link zur Vorschau nennen (get_preview zeigt Stand und Liste der Änderungen).
4. Erst wenn die Person ausdrücklich zustimmt, mit publish_draft veröffentlichen. discard_draft verwirft den Entwurf.

Fotos: request_upload aufrufen, der Person den Link geben, warten bis sie das Foto hochgeladen hat, dann save_news mit image.uploadId und einer Bildbeschreibung (alt).
Lehnt ein Werkzeug eine Eingabe ab, die Fehlerliste lesen, korrigieren und erneut speichern.`;

/** Server instructions: workflow plus the editorial rules of the content repo (spec 5.4). */
export async function buildInstructions(contentDir: string): Promise<string> {
  try {
    const rules = await readFile(join(contentDir, 'AGENTS.md'), 'utf8');
    return `${WORKFLOW}\n\n${rules.trim()}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      process.stderr.write(`AGENTS.md konnte nicht gelesen werden: ${String(error)}\n`);
    }
    return WORKFLOW;
  }
}
