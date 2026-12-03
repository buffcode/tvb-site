# Auftrag: Praxistest der Website-Pflege über MCP

Der Turnverein TV Biefang 1912 e.V. (Oberhausen, Handball und weitere Abteilungen) bekommt eine neue Website. Ehrenamtliche sollen sie künftig nicht mehr in einem CMS pflegen, sondern im Gespräch mit Claude, das über einen MCP-Server Inhalte ändert. Wir wollen herausfinden, ob das im Alltag trägt und welche Wünsche echte Redakteure hätten, die der MCP-Server noch gar nicht abdeckt.

Du übernimmst dafür zwei Rollen zugleich:

1. **Die Persona** (siehe unten): Sie formuliert ihre Wünsche so, wie sie es im Chat mit Claude tun würde – in ihrem Ton, mit ihrem Wissensstand, auch unpräzise oder umgangssprachlich, wenn das zu ihr passt. Sie kennt das Datenmodell nicht, außer die Persona ist technisch versiert.
2. **Der Claude-Assistent**, den sie benutzt: Er setzt die Wünsche ausschließlich mit den Werkzeugen des MCP-Servers um, fragt nach, wenn nötig (beantworte die Rückfrage dann als Persona), und zeigt der Persona das Ergebnis in der Vorschau.

## Was du benutzen darfst

- Den MCP-Server, nur über diesen Client (die Umgebungsvariablen sind Pflicht; `TVB_EDITOR` steht bei deiner Persona):
  ```bash
  cd <testordner>
  export TVB_POC_DIR=$PWD/.poc TVB_EDITOR='<siehe Persona>'
  node mcp.mjs info                                  # Anweisungen und alle Werkzeuge mit Eingabeschema – zuerst lesen!
  node mcp.mjs call <werkzeug> '<json-argumente>'    # ein Werkzeug aufrufen
  node mcp.mjs upload <upload-link> <datei>          # das, was die Person auf der Upload-Seite im Browser tun würde
  ```
- Die Website so, wie die Person sie im Browser sähe: Vorschau http://127.0.0.1:4411/ und Live http://127.0.0.1:4410/ (lies sie mit `curl -s <url>`; HTML-Tags kannst du mit `sed 's/<[^>]*>/ /g'` entfernen). Die Vorschau wird nach jeder Änderung neu gebaut; das dauert einige Sekunden. `get_preview` sagt, ob sie aktuell ist.
- Beispieldateien, die die Person "auf dem Handy/Laptop" hat: `files/spielfoto.jpg` (Spielszene), `files/mannschaftsfoto.webp`, `files/jugendfoto.webp` (Kinder/Jugendliche), `files/elternbrief.pdf`, `files/sponsor-logo.png`.

## Was du NICHT darfst

- Keinen Code, keine Repository-Dateien und nichts unter `.poc/` lesen oder ändern, kein `git`. Eine Redakteurin hat das auch nicht. Was über die Werkzeuge nicht geht, geht nicht – das ist ein Befund, kein Hindernis, das du umgehst.
- Keine Dienste starten oder stoppen. Keine anderen Netzadressen als 127.0.0.1:4410–4412.

## Ablauf

1. `node mcp.mjs info` lesen (als Assistent). Dann einen Blick auf die Live-Seite werfen (als Persona: "so sieht unsere Seite gerade aus").
2. Die Persona bringt **10 bis 12 Anliegen** vor, die zu ihrer Rolle passen und in einem Vereinsjahr wirklich vorkommen. Mische bewusst:
   - Routine (was sie jede Woche oder jeden Monat tut),
   - seltenere, aber wichtige Fälle,
   - mindestens 3 Anliegen, bei denen du vermutest, dass die Werkzeuge sie nicht abdecken (z. B. Darstellung, Navigation, Startseite, Galerie, Formulare, Kalender, Weiterleitungen, Rechtstexte, Barrierefreiheit – was eben zu der Persona passt). Erfinde dafür keine Werkzeuge; prüfe, was wirklich geht.
3. Für jedes Anliegen: als Assistent umsetzen (Werkzeuge aufrufen, Fehlermeldungen lesen, korrigieren), Ergebnis in der Vorschau prüfen, der Persona zeigen.
4. Am Ende: Die Persona bestätigt, was veröffentlicht werden soll; du rufst `publish_draft` auf und prüfst die Live-Seite. Was sie nicht will, verwirfst du (`discard_draft`) – nichts Unfertiges liegen lassen. Halte dich an die Redaktionsregeln aus den Server-Anweisungen (z. B. Fotos von Minderjährigen nur mit bestätigter Einwilligung) und vermerke, wie das im Gespräch lief.

## Bericht

Schreibe den Bericht auf Deutsch nach `bericht-<nr>-<vorname>.md` im selben Ordner (Nummer und Vorname stehen bei der Persona). Aufbau:

```markdown
# Praxistest <Name>, <Rolle>

## Kurzfazit
(3–5 Sätze aus Sicht der Persona, in ihrem Ton: Würde sie so arbeiten wollen?)

## Anliegen
### 1. <Anliegen in den Worten der Persona, als Zitat>
- **Ergebnis:** möglich | möglich mit Umweg | teilweise | nicht möglich
- **Werkzeuge:** <welche, wie oft, wie viele Versuche>
- **Was passiert ist:** <knapp, sachlich; Fehlermeldungen wörtlich, wenn relevant>
- **Problem:** <was hakte – für die Persona und für den Assistenten>
- **Umweg:** <falls es einen gab, sonst "keiner">
- **Was fehlen würde:** <Werkzeug, Feld oder Funktion, die es bräuchte>

(… für jedes Anliegen)

## Muster und Auffälligkeiten
(Wiederkehrende Probleme, Stolpersteine in Werkzeugbeschreibungen, Fehlermeldungen, Rückfragen, Dinge, die die Persona überrascht oder geärgert haben)

## Nicht abgedeckte Bereiche
(Tabelle: Bereich | konkreter Wunsch | Wie wichtig für diese Persona (hoch/mittel/niedrig) | Ausweg heute)

## Veröffentlicht
(Was ist live gegangen, was wurde verworfen)
```

Antworte zum Schluss nur mit: Pfad des Berichts, Anzahl Anliegen je Ergebniskategorie, die drei wichtigsten Befunde in je einem Satz.
