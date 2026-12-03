# Demo: Webseite über Claude bearbeiten (lokaler Proof of Concept)

Zeigt den geplanten Ablauf auf einem Rechner: Claude ändert Inhalte über den MCP-Server,
die Vorschau zeigt den Entwurf, `publish_draft` bringt ihn auf die lokale Live-Seite.
Spec: `docs/superpowers/specs/2026-12-01-mcp-poc-design.md`.

## Einrichten

```bash
npm install
npm run poc:init            # legt .poc/content aus content-template an (neu: -- --reset)
npm run poc                 # baut und zeigt Live, Vorschau und Upload-Seite
```

| Adresse | Inhalt |
|---|---|
| http://127.0.0.1:4410/ | Live (Branch `main`) |
| http://127.0.0.1:4411/ | Vorschau (Entwurf `draft/<name>`); lädt sich nach jedem fertigen Build von selbst neu (Abfrage alle 5 s) |
| http://127.0.0.1:4412/u/<id> | Upload-Seite (Link kommt von Claude) |

`npm run poc` muss während der Demo laufen. Die Seiten sind nur auf diesem Rechner erreichbar.

## Claude Code

```bash
claude mcp add tvb-website --env TVB_EDITOR='Erika Muster <erika@example.org>' -- node "$PWD/mcp/src/main.ts"
```

## Claude Desktop

In `claude_desktop_config.json` (Einstellungen → Entwickler → Konfiguration bearbeiten):

```json
{
  "mcpServers": {
    "tvb-website": {
      "command": "node",
      "args": ["/ABSOLUTER/PFAD/tv-biefang-website/mcp/src/main.ts"],
      "env": { "TVB_EDITOR": "Erika Muster <erika@example.org>" }
    }
  }
}
```

Claude Desktop unter Windows mit dem Repo in WSL: Node 26 muss in der Login-Shell auf dem `PATH` liegen.

```json
{
  "mcpServers": {
    "tvb-website": {
      "command": "wsl.exe",
      "args": ["bash", "-lc", "TVB_EDITOR='Erika Muster <erika@example.org>' exec node /home/<user>/workspace/tv-biefang-website/mcp/src/main.ts"]
    }
  }
}
```

Danach Claude Desktop neu starten. Unter "Suchen und Werkzeuge" erscheint `tvb-website`.

## Online-Vorschau (optional)

Mit `TVB_CONTENT_REMOTE` und `TVB_PAGES_HOST` schiebt der MCP-Server jeden Entwurf und jede Veröffentlichung nach
`tvb-content` auf GitHub; Vorschau und Live-Seite liegen dann auf Cloudflare Pages statt auf 127.0.0.1.
Einrichtung: `docs/runbooks/hosting-setup.md`. Die Upload-Seite bleibt lokal, `npm run poc` muss weiter laufen.

## Werkzeuge

| Werkzeug | Zweck |
|---|---|
| `list_content` | Einträge einer Inhaltsart auflisten |
| `get_content` | Einen Eintrag vollständig lesen (vor jeder Änderung) |
| `list_drafts` | Alle Entwürfe mit Zahl der Änderungen; der eigene ist markiert |
| `get_preview` | Vorschau-Link, Build-Stand und offene Änderungen, je Eintrag eine Zeile (neu, geändert, entfernt, umbenannt) |
| `save_news` | Beitrag anlegen oder ändern (nicht genannte Felder bleiben); `seoTitle`/`seoDescription` für Suchmaschinen |
| `save_event` | Termin anlegen oder ändern |
| `save_team` | Mannschaft anlegen oder ändern; `seoTitle`/`seoDescription` für Suchmaschinen |
| `save_department` | Abteilung anlegen oder ändern |
| `save_person` | Person anlegen oder ändern |
| `assign_role` | Rolle besetzen oder anlegen |
| `save_venue` | Ort anlegen oder ändern (`notes` nur für dauerhafte Hinweise) |
| `save_notice` | Zeitlich begrenzten Hinweis (Hallensperrung, Trainingsausfall) anlegen oder ändern; `from`/`to` begrenzen die Sichtbarkeit, `scope` sagt wo (global, Mannschaften, Abteilungen, Orte); nach `to` verschwindet er von selbst |
| `save_document` | Dokument (PDF oder Bild) anlegen oder ändern |
| `save_sponsor` | Sponsor anlegen oder ändern |
| `save_fees` | Beitragstabelle anlegen oder ändern |
| `save_page` | Textseite anlegen oder ändern; `seoTitle`/`seoDescription` für Suchmaschinen |
| `request_upload` | Upload-Link für Foto oder PDF |
| `view_upload` | Hochgeladenes Foto ansehen (kleine Vorschau als Bild), bevor Claude die Bildbeschreibung schreibt; bei PDFs nur ein Hinweis |
| `check_accessibility` | Barrierefreiheit prüfen (Entwurf, sonst live; ändert nichts): Bildbeschreibungen von Fotos, Galerien und Startseiten-Bildern, leere oder übersprungene Überschriften, Linktexte (nackte Adresse, „hier“/„mehr“, über 100 Zeichen), Bilder im Text (zeigt die Website nicht); je Eintrag mit dem Werkzeug zum Beheben |
| `publish_draft` | Entwurf live schalten (nur nach Zustimmung) |
| `discard_draft` | Entwurf verwerfen |
| `discard_entry` | Änderungen an einem einzelnen Eintrag (samt Fotos und PDFs) zurücknehmen; der Rest des Entwurfs bleibt |
| `rename_content` | ID und damit Adresse eines Eintrags ändern; alle Verweise und internen Links werden angepasst, die alte Adresse leitet auf die neue weiter (außer bei Orten) |
| `archive_content` | Eintrag ausblenden oder zurückholen (`archived: false`); löscht nichts. Die Adresse leitet auf die Übersicht weiter |
| `get_history` | Verlauf der Live-Seite: Datum, Person, Beschreibung, geänderte Einträge, mit Kennung je Änderung |
| `revert_change` | Eine veröffentlichte Änderung (Kennung aus `get_history`) im Entwurf zurücknehmen; live erst nach `publish_draft` |
| `list_redirects` | Alle Weiterleitungen auflisten |
| `save_redirect` | Alte Adresse (z. B. von der früheren Webseite) auf eine neue weiterleiten |
| `remove_redirect` | Eine Weiterleitung entfernen |
| `get_navigation` | Menü lesen: Hauptmenü, Untermenüs und Fußlinks mit Adresse je Ziel; kaputte Ziele sind markiert; ohne `navigation.yaml` das Standardmenü |
| `save_navigation` | Hauptmenü (`main`) und/oder Fußlinks (`footer`) ganz ersetzen; die Antwort nennt entfernte Menüpunkte |
| `get_home` | Startseite lesen: nummerierte Abschnitte mit Optionen und Zielen; ohne `home.yaml` die Standard-Startseite |
| `save_home` | Abschnitte der Startseite ganz ersetzen (Bilder per `uploadId` oder `file`, mit `alt`); die Antwort nennt entfernte Abschnitte |

## Demo-Ablauf

1. „Schreib einen kurzen Bericht: Die 1. Damen haben gestern 28:24 gegen Beispielstadt gewonnen.“
   → `save_news`; Vorschau 4411 zeigt den Beitrag auf der Startseite und unter Aktuelles.
2. „Leg für den 19. Dezember die Weihnachtsfeier in der Sporthalle an.“ → `save_event`; Vorschau `/termine/`.
3. „Die 1. Damen trainieren dienstags ab sofort von 19 bis 20:30 Uhr.“ → `save_team`; Vorschau `/trainingszeiten/`.
4. „Ich möchte ein Foto zum Bericht hochladen.“ → `request_upload`, Link öffnen, Foto wählen,
   Claude sieht es mit `view_upload` an, beschreibt es und ergänzt den Beitrag mit `save_news` und `id`; Text, Mannschaften und weitere Felder bleiben erhalten.
5. „Zeig mir die offenen Änderungen.“ → `get_preview`.
6. „Veröffentliche das.“ → `publish_draft`; Live 4410 zeigt die Änderungen nach dem Build.
7. „Die Sporthalle heißt jetzt Biefanghalle.“ → `save_venue` mit `id`; nur der Name ändert sich, Adresse und
   übrige Felder bleiben. Danach ruft Claude `rename_content` auf: die Adresse wandert von
   `/hallen/#sporthalle-beispiel` nach `/hallen/#biefanghalle`, Mannschaften und Termine verweisen auf die neue ID.
8. „Lade die Beitragsordnung als PDF hoch und stell sie unter Downloads.“ → `request_upload`, PDF (bis 5 MB)
   auf der Upload-Seite wählen, dann `save_document` mit `uploadId`; die Vorschau zeigt den Download.
9. „Was wurde zuletzt geändert?“ → `get_history`; „Nimm die letzte Änderung zurück.“ → `revert_change` mit der
   Kennung, danach `publish_draft`.
10. „Der alte Link /index.php/verein soll auf die Vereinsseite führen.“ → `save_redirect`; die Vorschau antwortet
    mit 301 auf das Ziel.
11. „Nimm die Seite ‚Infos für Eltern‘ ins Menü unter ‚Verein‘ auf, und zeig auf der Startseite einen Hinweis ‚Halle
    geschlossen‘ und den Beitrag zum Saisonstart groß.“ → `get_navigation`, `save_navigation`, `get_home`,
    `save_home` (ganze Struktur zurückgeschickt, nur mit der Änderung); die Antwort nennt, was verschwunden ist;
    die Vorschau zeigt Menü und Startseite. `rename_content` der Seite passt Menü und Startseite mit an;
    `archive_content` einer Seite im Menü wird abgelehnt und nennt die Fundstellen.
12. Zum Zeigen der Prüfung: „Leg einen Termin am 31.02. an.“ → Claude bekommt eine Fehlerliste und korrigiert.
13. „Die Sporthalle ist vom 23.12. bis 6.1. gesperrt.“ → `save_notice` mit `from`, `to` und
    `scope.venues`; die Vorschau zeigt den Hinweis bei den Mannschaften dieser Halle, auf `/hallen/` und
    `/trainingszeiten/`. Nach dem letzten Tag verschwindet er beim nächtlichen Neubau von selbst.

Neu beginnen: `npm run poc` stoppen, `npm run poc:init -- --reset`, wieder starten.

## Grenzen des Proof of Concept

- Es arbeitet immer nur eine Person gleichzeitig.
- Die Vorschau zeigt den zuletzt bearbeiteten Entwurf.
- Ein fehlgeschlagener Build wird erst nach der nächsten Änderung, am nächsten Tag oder nach einem
  Neustart von `npm run poc` wiederholt.
- Live und jede Vorschau werden einmal neu gebaut, wenn in Berlin ein neuer Tag beginnt, damit
  zeitlich begrenzte Hinweise erscheinen und verschwinden. Das gilt nur, solange `npm run poc` läuft.
- Der Build nutzt den Stand des Arbeitsverzeichnisses; ein Commit während eines Builds wird vom
  folgenden Build geprüft.
- Fehlermeldungen zu falschen Eingabeformaten kommen mit einem englischen Präfix vom SDK.
