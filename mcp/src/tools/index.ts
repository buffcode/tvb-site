import type { McpServer } from '@modelcontextprotocol/server';
import type { ToolContext } from '../context.ts';
import { BackendUnavailableError } from '../backend.ts';
import { describeError, log } from '../log.ts';
import { createSerial } from '../serial.ts';
import { fail, type ToolResult } from '../result.ts';
import { archiveContent, archiveContentShape, type ArchiveContentInput } from './archive.ts';
import { listDrafts } from './drafts.ts';
import {
  getHistory,
  getHistoryShape,
  revertChange,
  revertChangeShape,
  type GetHistoryInput,
  type RevertChangeInput,
} from './history.ts';
import { assignRole, assignRoleShape, type AssignRoleInput } from './assign-role.ts';
import { checkAccessibility } from './check-accessibility.ts';
import {
  saveDepartment,
  saveDepartmentShape,
  type SaveDepartmentInput,
} from './save-department.ts';
import { saveDocument, saveDocumentShape, type SaveDocumentInput } from './save-document.ts';
import { saveFees, saveFeesShape, type SaveFeesInput } from './save-fees.ts';
import { savePage, savePageShape, type SavePageInput } from './save-page.ts';
import { savePerson, savePersonShape, type SavePersonInput } from './save-person.ts';
import { saveSponsor, saveSponsorShape, type SaveSponsorInput } from './save-sponsor.ts';
import { saveVenue, saveVenueShape, type SaveVenueInput } from './save-venue.ts';
import { discardDraft, getPreview, publishDraft } from './draft.ts';
import { discardEntry, discardEntryShape, type DiscardEntryInput } from './discard-entry.ts';
import { getContent, getContentShape, listContent, listContentShape } from './read.ts';
import { saveEvent, saveEventShape, type SaveEventInput } from './save-event.ts';
import { saveNews, saveNewsShape } from './save-news.ts';
import { saveNotice, saveNoticeShape, type SaveNoticeInput } from './save-notice.ts';
import { saveTeam, saveTeamShape, type SaveTeamInput } from './save-team.ts';
import { renameContent, renameContentShape, type RenameContentInput } from './rename.ts';
import {
  listRedirects,
  removeRedirect,
  removeRedirectShape,
  saveRedirect,
  saveRedirectShape,
  type RemoveRedirectInput,
  type SaveRedirectInput,
} from './redirects.ts';
import { getHome, saveHome, saveHomeShape, type SaveHomeInput } from './home.ts';
import {
  getNavigation,
  saveNavigation,
  saveNavigationShape,
  type SaveNavigationInput,
} from './navigation.ts';
import { requestUpload } from './upload.ts';
import { viewUpload, viewUploadShape, type ViewUploadInput } from './view-upload.ts';
import { strictInput } from '../strict-input.ts';

/** All tool calls share one queue so two calls never touch git or the worktree at once. */
const serial = createSerial();

function guarded(run: () => Promise<ToolResult>): Promise<ToolResult> {
  return serial.run(async () => {
    try {
      return await run();
    } catch (error) {
      log(`tool error: ${describeError(error)}`);
      if (error instanceof BackendUnavailableError) return fail(error.message);
      return fail('Unerwarteter Fehler. Es wurde nichts geändert.');
    }
  });
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false,
  };
  const destructive = {
    readOnlyHint: false,
    destructiveHint: true,
    openWorldHint: false,
  };

  server.registerTool(
    'list_content',
    {
      title: 'Inhalte auflisten',
      description: 'Listet die Einträge einer Inhaltsart mit ID und Titel.',
      inputSchema: strictInput(listContentShape),
      annotations: read,
    },
    (input) => guarded(() => listContent(ctx, input)),
  );
  server.registerTool(
    'get_content',
    {
      title: 'Inhalt lesen',
      description: 'Zeigt einen Eintrag vollständig, so wie er gespeichert ist.',
      inputSchema: strictInput(getContentShape),
      annotations: read,
    },
    (input) => guarded(() => getContent(ctx, input)),
  );
  server.registerTool(
    'list_drafts',
    {
      title: 'Entwürfe auflisten',
      description:
        'Listet alle Entwürfe (Änderungen, die noch nicht live sind) mit der Zahl ihrer Änderungen und kennzeichnet den eigenen.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => listDrafts(ctx)),
  );
  server.registerTool(
    'save_news',
    {
      title: 'Beitrag speichern',
      description:
        'Legt einen Beitrag für "Aktuelles" an (ohne id; Titel, Datum und Text nötig) oder ändert einen bestehenden (mit id). Beim Ändern bleiben nicht genannte Felder (Text, Foto, Galerie, Mannschaften) erhalten; Listen werden ganz ersetzt, auch die Galerie (gallery). publishAt plant die Veröffentlichung: die Live-Seite zeigt den Beitrag erst ab diesem Tag. seoTitle und seoDescription sind Titel und Beschreibung für Suchmaschinen.',
      inputSchema: strictInput(saveNewsShape),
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
      inputSchema: strictInput(saveEventShape),
      annotations: write,
    },
    (input) => guarded(() => saveEvent(ctx, input as SaveEventInput)),
  );
  server.registerTool(
    'save_team',
    {
      title: 'Mannschaft ändern',
      description:
        'Legt eine Mannschaft an (ohne id) oder ändert eine bestehende (mit id), z. B. Trainingszeiten (trainingSlots), Trainer oder Liga. seoTitle und seoDescription sind Titel und Beschreibung für Suchmaschinen. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(saveTeamShape),
      annotations: write,
    },
    (input) => guarded(() => saveTeam(ctx, input as SaveTeamInput)),
  );
  server.registerTool(
    'save_department',
    {
      title: 'Abteilung speichern',
      description:
        'Legt eine Abteilung an (ohne id) oder ändert eine bestehende (mit id), z. B. Beschreibung, Leitung oder Trainingszeiten. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(saveDepartmentShape),
      annotations: write,
    },
    (input) => guarded(() => saveDepartment(ctx, input as SaveDepartmentInput)),
  );
  server.registerTool(
    'save_person',
    {
      title: 'Person speichern',
      description:
        'Legt eine Person an (ohne id) oder ändert eine bestehende (mit id), z. B. Name, Telefon oder Foto. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(savePersonShape),
      annotations: write,
    },
    (input) => guarded(() => savePerson(ctx, input as SavePersonInput)),
  );
  server.registerTool(
    'assign_role',
    {
      title: 'Rolle zuweisen',
      description:
        'Setzt die Personen (people, IDs aus list_content people) einer Rolle, z. B. nach einer Wahl. Kann auch eine neue Rolle mit title und kind anlegen (ohne id) oder eine bestehende ändern (mit id). Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(assignRoleShape),
      annotations: write,
    },
    (input) => guarded(() => assignRole(ctx, input as AssignRoleInput)),
  );
  server.registerTool(
    'save_venue',
    {
      title: 'Ort speichern',
      description:
        'Legt einen Ort (Halle, Platz, Vereinsheim) an (ohne id) oder ändert einen bestehenden (mit id). Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(saveVenueShape),
      annotations: write,
    },
    (input) => guarded(() => saveVenue(ctx, input as SaveVenueInput)),
  );
  server.registerTool(
    'save_notice',
    {
      title: 'Hinweis speichern',
      description:
        'Legt einen zeitlich begrenzten Hinweis an (ohne id; Titel, Text und Bereich scope nötig) oder ändert einen bestehenden (mit id), z. B. Hallensperrung oder Trainingsausfall. from und to begrenzen die Sichtbarkeit; nach to verschwindet der Hinweis von selbst. scope legt fest, wo er erscheint (global oder bei Mannschaften, Abteilungen, Orten) und wird beim Ändern ganz ersetzt. Nicht genannte Felder bleiben erhalten.',
      inputSchema: strictInput(saveNoticeShape),
      annotations: write,
    },
    (input) => guarded(() => saveNotice(ctx, input as SaveNoticeInput)),
  );
  server.registerTool(
    'save_document',
    {
      title: 'Dokument speichern',
      description:
        'Legt ein Dokument zum Herunterladen an (ohne id) oder ändert ein bestehendes (mit id). Die Datei (PDF oder Bild) kommt per request_upload. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(saveDocumentShape),
      annotations: write,
    },
    (input) => guarded(() => saveDocument(ctx, input as SaveDocumentInput)),
  );
  server.registerTool(
    'save_sponsor',
    {
      title: 'Sponsor speichern',
      description:
        'Legt einen Sponsor an (ohne id) oder ändert einen bestehenden (mit id). Das Logo kommt per request_upload. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(saveSponsorShape),
      annotations: write,
    },
    (input) => guarded(() => saveSponsor(ctx, input as SaveSponsorInput)),
  );
  server.registerTool(
    'save_fees',
    {
      title: 'Beitragstabelle speichern',
      description:
        'Legt eine Beitragstabelle an (ohne id) oder ändert eine bestehende (mit id). Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt. Neue Beiträge ab einem Stichtag: neue Tabelle mit validFrom und replaces (die bisherige Tabelle) anlegen, die alte nicht ändern.',
      inputSchema: strictInput(saveFeesShape),
      annotations: write,
    },
    (input) => guarded(() => saveFees(ctx, input as SaveFeesInput)),
  );
  server.registerTool(
    'save_page',
    {
      title: 'Seite speichern',
      description:
        'Legt eine Textseite an (ohne id) oder ändert eine bestehende (mit id). Der Text (Markdown) steht im Feld text; beim Ändern bleibt er ohne text erhalten. image zeigt ein Bild unter dem Titel, gallery eine Fotogalerie nach dem Text. updated (JJJJ-MM-TT) erscheint als „Stand“ unter dem Titel; bei Pflichtseiten nach jeder Änderung auf das heutige Datum setzen. seoTitle und seoDescription sind Titel und Beschreibung für Suchmaschinen. Nicht genannte Felder bleiben erhalten; Listen werden ganz ersetzt.',
      inputSchema: strictInput(savePageShape),
      annotations: write,
    },
    (input) => guarded(() => savePage(ctx, input as SavePageInput)),
  );
  server.registerTool(
    'request_upload',
    {
      title: 'Datei-Upload anfordern',
      description:
        'Erzeugt einen Link zur Upload-Seite für ein Foto (bis 2 MB) oder ein PDF (bis 5 MB). Gilt 30 Minuten.',
      inputSchema: strictInput(),
      annotations: write,
    },
    () => guarded(() => requestUpload(ctx)),
  );
  server.registerTool(
    'view_upload',
    {
      title: 'Hochgeladenes Foto ansehen',
      description:
        'Zeigt ein über request_upload hochgeladenes Foto als Bild, damit du es vor dem Speichern ansiehst und die Bildbeschreibung (alt) daraus schreibst. Bei einem PDF nur ein Hinweis. Ändert nichts.',
      inputSchema: strictInput(viewUploadShape),
      annotations: read,
    },
    (input) => guarded(() => viewUpload(ctx, input as ViewUploadInput)),
  );
  server.registerTool(
    'get_preview',
    {
      title: 'Vorschau anzeigen',
      description: 'Zeigt den Link zur Vorschau, ob sie aktuell ist, und die offenen Änderungen.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => getPreview(ctx)),
  );
  server.registerTool(
    'check_accessibility',
    {
      title: 'Barrierefreiheit prüfen',
      description:
        'Prüft alle nicht archivierten Inhalte (Entwurf, sonst Live-Seite) auf Barrieren: fehlende, zu kurze oder nichtssagende Bildbeschreibungen (alt) bei Fotos, Galerien und Bildern der Startseite, leere oder übersprungene Überschriften, Links mit nackter Adresse, „hier“/„mehr“ oder über 100 Zeichen, Bilder im Text. Nennt je Eintrag die Funde und das Werkzeug zum Beheben. Ändert nichts.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => checkAccessibility(ctx)),
  );
  server.registerTool(
    'publish_draft',
    {
      title: 'Entwurf veröffentlichen',
      description:
        'Übernimmt alle Änderungen des Entwurfs auf die Live-Seite. Nur nach ausdrücklicher Zustimmung der Person.',
      inputSchema: strictInput(),
      annotations: destructive,
    },
    () => guarded(() => publishDraft(ctx)),
  );
  server.registerTool(
    'discard_draft',
    {
      title: 'Entwurf verwerfen',
      description: 'Verwirft alle noch nicht veröffentlichten Änderungen.',
      inputSchema: strictInput(),
      annotations: destructive,
    },
    () => guarded(() => discardDraft(ctx)),
  );
  server.registerTool(
    'discard_entry',
    {
      title: 'Änderung an einem Eintrag zurücknehmen',
      description:
        'Nimmt alle Änderungen an einem einzelnen Eintrag im Entwurf zurück (Eintrag und zugehörige Fotos oder PDFs), sodass er wieder der Live-Seite entspricht. Ein im Entwurf neuer Eintrag wird entfernt. Die anderen Änderungen im Entwurf bleiben. Die offenen Änderungen zeigt get_preview.',
      inputSchema: strictInput(discardEntryShape),
      annotations: destructive,
    },
    (input) => guarded(() => discardEntry(ctx, input as DiscardEntryInput)),
  );
  server.registerTool(
    'archive_content',
    {
      title: 'Inhalt archivieren',
      description:
        'Blendet einen Eintrag von der Website aus (archived true) oder holt ihn zurück (archived false). Löscht nichts. Nutze das statt Löschen.',
      inputSchema: strictInput(archiveContentShape),
      annotations: destructive,
    },
    (input) => guarded(() => archiveContent(ctx, input as ArchiveContentInput)),
  );
  server.registerTool(
    'rename_content',
    {
      title: 'ID und Adresse ändern',
      description:
        'Ändert die ID eines Eintrags und damit seine Adresse auf der Website, und passt alle Verweise und internen Links darauf an. Die alte Adresse leitet danach auf die neue weiter. Nur nach einer dauerhaften Änderung des Namens oder Titels nutzen, damit die Adresse zum neuen Namen passt; nie für vorübergehende Zusätze wie „ABGESAGT:“ oder „VERSCHOBEN:“, nie für Beiträge (nur auf Wunsch) und nie für die Pflichtseiten (impressum, datenschutz, praevention). Im Zweifel die Person fragen, ob der Name dauerhaft ist.',
      inputSchema: strictInput(renameContentShape),
      annotations: write,
    },
    (input) => guarded(() => renameContent(ctx, input as RenameContentInput)),
  );
  server.registerTool(
    'get_history',
    {
      title: 'Verlauf der Live-Seite',
      description:
        'Zeigt die letzten Änderungen auf der Live-Seite: Datum, Person, Beschreibung und geänderte Einträge, jeweils mit einer Kennung für revert_change. Mit collection und id nur für einen Eintrag (Umbenennungen werden verfolgt). Ändert nichts.',
      inputSchema: strictInput(getHistoryShape),
      annotations: read,
    },
    (input) => guarded(() => getHistory(ctx, input as GetHistoryInput)),
  );
  server.registerTool(
    'revert_change',
    {
      title: 'Veröffentlichte Änderung zurücknehmen',
      description:
        'Nimmt eine bereits veröffentlichte Änderung (Kennung aus get_history) im Entwurf zurück. Die Live-Seite ändert sich erst mit publish_draft. Bei einem Konflikt mit späteren Änderungen oder ungültigem Ergebnis bleibt der Entwurf unverändert.',
      inputSchema: strictInput(revertChangeShape),
      annotations: destructive,
    },
    (input) => guarded(() => revertChange(ctx, input as RevertChangeInput)),
  );
  server.registerTool(
    'list_redirects',
    {
      title: 'Weiterleitungen auflisten',
      description:
        'Listet alle Weiterleitungen von alten auf neue Adressen. Umbenennen und Archivieren legen sie selbst an.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => listRedirects(ctx)),
  );
  server.registerTool(
    'save_redirect',
    {
      title: 'Weiterleitung speichern',
      description:
        'Leitet eine alte Adresse (Pfad, z. B. /index.php/verein von der früheren Webseite) auf eine neue Adresse oder einen https-Link weiter. Eine bestehende Weiterleitung derselben alten Adresse wird ersetzt. Die alte Adresse darf keine bestehende Seite sein.',
      inputSchema: strictInput(saveRedirectShape),
      annotations: write,
    },
    (input) => guarded(() => saveRedirect(ctx, input as SaveRedirectInput)),
  );
  server.registerTool(
    'remove_redirect',
    {
      title: 'Weiterleitung entfernen',
      description:
        'Entfernt die Weiterleitung einer alten Adresse (siehe list_redirects). Die alte Adresse führt danach ins Leere.',
      inputSchema: strictInput(removeRedirectShape),
      annotations: destructive,
    },
    (input) => guarded(() => removeRedirect(ctx, input as RemoveRedirectInput)),
  );
  server.registerTool(
    'get_navigation',
    {
      title: 'Menü anzeigen',
      description:
        'Zeigt das Menü der Website (Hauptmenü, Untermenüs, Links im Fuß) mit der Adresse jedes Ziels und markiert kaputte Ziele. Ohne eigene navigation.yaml ist es das Standardmenü; die Antwort sagt das. Vor jeder Änderung am Menü lesen.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => getNavigation(ctx)),
  );
  server.registerTool(
    'save_navigation',
    {
      title: 'Menü speichern',
      description:
        'Ersetzt das Hauptmenü (main) und/oder die zusätzlichen Fußlinks (footer). Die Liste wird ganz ersetzt: die ganze Struktur aus get_navigation zurückschicken, nur mit der gewünschten Änderung. Die Antwort nennt entfernte Menüpunkte; das der Person sagen. Ziele: area:<Bereich>, page:<id>, team:<id>, department:<id>, event:<id>, news:<id> oder https-Link.',
      inputSchema: strictInput(saveNavigationShape),
      annotations: write,
    },
    (input) => guarded(() => saveNavigation(ctx, input as SaveNavigationInput)),
  );
  server.registerTool(
    'get_home',
    {
      title: 'Startseite anzeigen',
      description:
        'Zeigt die Abschnitte der Startseite in ihrer Reihenfolge mit Nummer, Optionen und Zielen. Ohne eigene home.yaml ist es die Standard-Startseite; die Antwort sagt das. Vor jeder Änderung an der Startseite lesen.',
      inputSchema: strictInput(),
      annotations: read,
    },
    () => guarded(() => getHome(ctx)),
  );
  server.registerTool(
    'save_home',
    {
      title: 'Startseite speichern',
      description:
        'Ersetzt die Abschnitte der Startseite (sections). Die Liste wird ganz ersetzt: die ganze Liste aus get_home zurückschicken, nur mit der gewünschten Änderung. Die Antwort nennt entfernte Abschnitte; das der Person sagen. Bilder per request_upload (uploadId) oder vorhandene Datei (file), immer mit alt.',
      inputSchema: strictInput(saveHomeShape),
      annotations: write,
    },
    (input) => guarded(() => saveHome(ctx, input as SaveHomeInput)),
  );
}
