# Praxistest Gisela Hoffmann, Pressewartin

## Kurzfazit
Also, das Schreiben und Fotos einfügen ging erstaunlich gut, das hat mir besser gefallen als das alte Joomla. Spielbericht, Einladung und Ehrung waren in Minuten fertig. Aber: Ich wollte mehrere Fotos in einen Bericht, einen Bericht oben anheften und Text farbig machen, und das geht alles nicht. Und ich habe zweimal etwas "kaputt gemacht" (das Foto war plötzlich weg, ein Test-Beitrag war nicht mehr loszuwerden), das hat mich verunsichert. Mit Fotogalerie und Anheften würde ich so arbeiten, ohne nicht ganz.

## Anliegen
### 1. "Ich hab den Bericht vom Sonntag, die Erste hat 28:24 gewonnen, hier ist das Foto vom Sprungwurf."
- **Ergebnis:** möglich
- **Werkzeuge:** request_upload 1x, upload, save_news 1x (1 Versuch)
- **Was passiert ist:** Bericht mit Foto, Bildunterschrift, Mannschaft verknüpft; erschien oben in Aktuelles.
- **Problem:** keins. Die ID wird aus Datum und Titel gebildet und ist lang (`...beispielstadt-28`), für Gisela unsichtbar.
- **Umweg:** keiner
- **Was fehlen würde:** nichts

### 2. "Beim Saisonstart-Bericht habe ich das Ergebnis vergessen, kannst du 31:27 ergänzen?"
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** get_content 1x, save_news 2x
- **Was passiert ist:** save_news ersetzt vollständig. Mein erster Aufruf ließ das Bild weg, es verschwand kommentarlos ("image" fehlte danach in get_content). Zweiter Aufruf mit Bild stellte es her.
- **Problem:** Für die Persona gefährlich: "alte Berichte erhalten bleiben" und "nichts kaputt machen" werden von dieser Semantik verletzt. Anders als bei allen anderen save_*-Werkzeugen bleiben hier nicht genannte Felder nicht erhalten. Kein Hinweis in der Antwort, dass ein Bild entfernt wurde.
- **Umweg:** Beim Ändern immer alle Felder aus get_content mitschicken.
- **Was fehlen würde:** Teil-Update (nur genannte Felder ändern) wie bei den anderen save_*, oder Warnung beim Entfernen von Bild/Teams.

### 3. "Wir machen am 19. Dezember Weihnachtsfeier, das soll im Kalender stehen und eine Einladung auf die Startseite."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** save_event 2x, save_news 1x
- **Was passiert ist:** Erster save_event: `[FEHLER] ... end: Ungültige Eingabe: erwartet string, erhalten undefined`. Enddatum ist Pflicht, auch für eintägige Termine, steht aber nicht im Schema als required. Nach `end` = `start` ging es. Der Beitrag verlinkt auf `/termine/weihnachtsfeier-des-tv-biefang/`; diese Adresse musste der Assistent erraten (Muster aus dem Titel).
- **Problem:** Fehlermeldung nennt nur Dateipfad und Feld, für Laien unverständlich; Uhrzeit hat der Termin kein eigenes Feld (nur `schedule` oder im Text).
- **Umweg:** Enddatum = Startdatum; Uhrzeit in die Beschreibung.
- **Was fehlen würde:** Uhrzeit/Ort-Freitext am Termin, `end` optional, Verknüpfung Beitrag zu Termin ohne Adressraten.

### 4. "Zwei Mitglieder werden für 25 Jahre geehrt, das soll hübsch aussehen mit Foto."
- **Ergebnis:** teilweise
- **Werkzeuge:** save_news 1x
- **Was passiert ist:** Text mit Namen (Erwachsene) gespeichert. Foto der Jubilare nicht hinzugefügt, da Persona keins hochgeladen hatte (Handy-Foto wäre per Upload möglich).
- **Problem:** keins technisch.
- **Umweg:** keiner
- **Was fehlen würde:** nichts (bei mehreren Fotos siehe 5)

### 5. "Von unserem Sommerfest habe ich 30 Fotos von den Eltern, mach bitte eine schöne Galerie."
- **Ergebnis:** nicht möglich
- **Werkzeuge:** request_upload 2x, save_news 4x
- **Was passiert ist:** save_news kennt nur ein `image`. Ein erfundenes Feld `images` wurde stillschweigend verworfen (Speichern "erfolgreich", get_content zeigte nur den Text). Markdown-Bild `![..](media/x.webp)` wurde abgelehnt: `Link nicht erlaubt: media/mannschaftsfoto.webp (nur https:// oder interne Pfade mit /)`. Mit `/media/spielfoto.jpg` wurde es akzeptiert, aber in der Vorschau nicht als Bild gerendert (und die Datei gibt 404).
- **Problem:** Stillschweigend ignorierte Felder; Fehlermeldung verrät den Weg nicht; Persona wäre überzeugt, die Galerie sei da.
- **Umweg:** Mehrere Beiträge mit je einem Foto. Entwurf nicht veröffentlicht.
- **Was fehlen würde:** Mehrere Bilder pro Beitrag (Galerie) mit Bildunterschriften; Fehler bei unbekannten Feldern.

### 6. "Den Weihnachtsbericht möchte ich oben festpinnen, damit er nicht nach unten rutscht."
- **Ergebnis:** nicht möglich
- **Werkzeuge:** save_news 1x (Probe mit `pinned: true`)
- **Was passiert ist:** Feld wurde stillschweigend verworfen. Zudem: Meine Probe überschrieb versehentlich den Text mit "x" (Ersetzen-Semantik, siehe 2); musste neu geschrieben werden.
- **Problem:** Sortierung nur nach Datum; Datum auf die Zukunft setzen wäre ein Hack, nicht erprobt.
- **Umweg:** Neuestes Datum geben; hält nur bis zum nächsten Beitrag.
- **Was fehlen würde:** "Angeheftet"-Feld bei Beiträgen bzw. Hervorhebung auf der Startseite.

### 7. "Kann die Überschrift rot und das Wort 'Wichtig' fett sein?"
- **Ergebnis:** teilweise
- **Werkzeuge:** save_news 1x (Probe mit HTML)
- **Was passiert ist:** Fett per Markdown geht. Farbe per `<span style=...>` wurde ohne Fehler gespeichert, erscheint aber als sichtbarer Quelltext (`&lt;span style=...`) in Aktuelles. Das Werkzeug sagt "Kein HTML", prüft aber nicht.
- **Problem:** Persona hätte es veröffentlicht und die Seite wäre kaputt aussehend gewesen.
- **Umweg:** Fett/kursiv/Überschrift verwenden.
- **Was fehlen würde:** Ablehnung von HTML mit klarer Meldung; ggf. Hervorhebungsstil (Hinweisbox).

### 8. "Den alten Bericht über die Helfer in der Halle kann weg."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** archive_content 1x
- **Was passiert ist:** Ausgeblendet; Seite liefert danach 404, auf Live nicht mehr gelistet. Es ist ein Ausblenden, kein Löschen (Datei bleibt); passt zu "alte Berichte bleiben erhalten".
- **Problem:** Persona versteht den Unterschied; Assistent muss ihn klar sagen. Veraltete Verlinkungen auf den Beitrag werden nicht gemeldet.
- **Umweg:** keiner (Archivieren ist der vorgesehene Weg)
- **Was fehlen würde:** Ein Archiv-Bereich für Besucher ("Ältere Berichte") bzw. Hinweis auf eingehende Links.

### 9. "Die D-Jugend hat 19:14 gewonnen, hier das Foto, und die Torschützinnen waren Lena 5, Mia 3 ..."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** request_upload 1x, save_news 1x
- **Was passiert ist:** Redaktionsregeln: Assistent fragte einmal nach der Einwilligung für das Foto (Persona: "Liegt vor, hat der Vorstand"). Torschützinnen (Minderjährige) wurden nicht namentlich genannt; Bericht nennt nur das Ergebnis und "die Mädels". Persona war etwas enttäuscht, akzeptierte es.
- **Problem:** Regeln werden vom Werkzeug nicht erzwungen, nur vom Assistenten; Einwilligung wird nicht gespeichert (nur im Gespräch bestätigt).
- **Umweg:** Namen weglassen; das ist gewollt.
- **Was fehlen würde:** Feld "Einwilligung bestätigt" am Foto, damit es im Nachhinein nachvollziehbar ist.

### 10. "Die Weihnachtsfeier muss leider ausfallen, kannst du das als abgesagt kennzeichnen?"
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** save_event 2x, rename_content 2x
- **Was passiert ist:** Titel mit "ABGESAGT:" versehen. Laut Server-Anweisungen danach rename_content: Adresse wurde `abgesagt-weihnachtsfeier-...`, der Link im Beitrag wurde automatisch angepasst. Zurücknehmen brauchte nochmal save_event + rename_content. Nicht veröffentlicht (nur als Test, Persona hatte es sich anders überlegt).
- **Problem:** Eine Absage ändert die Adresse des Termins (Links von außen, z.B. aus WhatsApp, gehen ins Leere: "die alte Adresse gilt nicht mehr").
- **Umweg:** Titelpräfix, Beschreibungstext; oder archive_content (dann 404 statt Hinweis).
- **Was fehlen würde:** Statusfeld "abgesagt/verschoben" am Termin, das die Seite sichtbar anzeigt, ohne Adresse zu ändern.

### 11. "Ich möchte einen Nachruf auf der Seite 'Verein' hinterlegen und das Foto vom Verstorbenen."
- **Ergebnis:** teilweise
- **Werkzeuge:** save_page 1x (Probe), archive_content 1x
- **Was passiert ist:** save_page legt Seite an; kein Foto-Feld bei Seiten, kein Navigationseintrag steuerbar. Als Beitrag (save_news) möglich. Eine Probeseite war danach nur zu archivieren, nicht zu entfernen.
- **Problem:** Wohin gehört ein Nachruf? Persona weiß es nicht; Assistent muss entscheiden (Beitrag).
- **Umweg:** Nachruf als Beitrag mit Foto.
- **Was fehlen würde:** Bild an Seiten; Kategorie "Nachruf".

### 12. "Auf der Startseite soll der Bericht vom Wochenende als Erstes stehen, und im Menü brauche ich 'Presse'."
- **Ergebnis:** nicht möglich
- **Werkzeuge:** save_page 1x (Probe "startseite"), archive_content 1x
- **Was passiert ist:** Startseite und Menü haben kein Werkzeug; save_page mit id `startseite` legte nur eine neue unsichtbare Seite an (kein Fehler, keine Wirkung auf die Startseite). Startseite zeigt automatisch die neuesten Beiträge und den nächsten Termin.
- **Problem:** Persona fragt vergeblich nach Menü und Startseite.
- **Umweg:** Neuer Beitrag mit neuestem Datum erscheint automatisch auf der Startseite.
- **Was fehlen würde:** Menü/Navigation, Hervorhebung auf Startseite.

## Muster und Auffälligkeiten
- Unbekannte Felder (`images`, `pinned`) werden ohne Fehlermeldung verworfen. Persona würde glauben, es habe geklappt. Das ist der größte Stolperstein.
- save_news ersetzt vollständig, die anderen save_* ändern teilweise. Inkonsistent; ein vergessenes Bild/Teams geht lautlos verloren.
- Es gibt keine Möglichkeit, einzelne Entwurfsänderungen zurückzunehmen: nur alles verwerfen oder alles veröffentlichen. Testbeiträge (Probe mit HTML, Probeseiten) ließen sich nur per Archivieren neutralisieren; ich habe den gesamten Entwurf verworfen und die gewollten Änderungen neu angelegt (inklusive neuer Uploads).
- get_preview listet eine Änderung mehrfach (jede Speicherung einzeln); bei 7 Beiträgen etwa 25 Zeilen.
- Wörtlich unverständlich für Laien: Fehlermeldungen nennen Dateipfade (`events/weihnachtsfeier-des-tv-biefang.yaml → end: ...`).
- Adressen (IDs) muss der Assistent selbst erraten/ableiten; rename_content ist bei jeder Titeländerung nötig und macht alte Links ungültig.
- Positiv: Fotos mit Alt-Text/Bildunterschrift, Upload-Link, Vorschau und Entwurf-Prinzip werden gut verstanden; Redaktionsregeln sind für den Assistenten klar.

## Nicht abgedeckte Bereiche
| Bereich | konkreter Wunsch | Wichtigkeit | Ausweg heute |
|---|---|---|---|
| Beiträge | mehrere Fotos / Galerie pro Bericht | hoch | mehrere Einzelbeiträge |
| Beiträge | Bericht oben anheften | mittel | neues Datum |
| Beiträge | Text farbig | niedrig | fett/kursiv |
| Termine | Absage-Status, Uhrzeit-Feld, optionales Enddatum | mittel | Titelpräfix, Beschreibung |
| Startseite/Navigation | Bericht hervorheben, Menüpunkt "Presse" | mittel | keiner |
| Seiten | Foto an Textseiten (Nachruf) | niedrig | als Beitrag |
| Entwurf | einzelne Änderung zurücknehmen | hoch | Entwurf verwerfen, neu anlegen |
| Foto-Einwilligung | Einwilligung am Foto vermerken | mittel | im Gespräch bestätigen |
| Archiv | alte Berichte für Besucher auffindbar | mittel | keiner |

## Veröffentlicht
Veröffentlicht (7 Änderungen): Spielbericht 1. Damen 28:24 mit Foto; Bericht D-Jugend 19:14 mit Foto (Einwilligung bestätigt, keine Namen der Kinder); Saisonstart-Bericht mit Ergebnis (Bild erhalten); Termin und Einladungsbeitrag Weihnachtsfeier am 19.12.; Jubilare-Beitrag; Beitrag "Helfende Hände" archiviert (nicht mehr sichtbar). Live geprüft: neue Beiträge in Aktuelles, Termin-Seite 200, alter Beitrag weg.
Verworfen: erster Entwurf komplett (Testbeitrag mit HTML, Sommerfest-Galerie-Versuch, Absage-Test der Weihnachtsfeier, Probeseiten "startseite" und "nachruf"); die gewollten Änderungen wurden danach neu angelegt.
