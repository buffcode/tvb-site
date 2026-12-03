# Praxistest Dr. Sandra Yilmaz, 2. Vorsitzende

## Kurzfazit
Für Personal, Beiträge, Sponsoren und Textseiten ist das brauchbar: Die Änderungen landen im Entwurf, die Vorschau ist schnell da, und die Server-Anweisungen mit der Pflicht zum Umbenennen sind hilfreich. Mir fehlt aber das, was ich als Verantwortliche für Datenschutz und Satzung brauche: eine Änderungshistorie (wer, was, wann), ein Rückgängig-Werkzeug, Weiterleitungen, SEO-Felder und Einfluss auf die Menüstruktur. Besonders ärgerlich: Unbekannte Felder werden stillschweigend mit "Keine Änderung" quittiert, statt abgelehnt zu werden. Ein Umbenennen bricht außerdem öffentliche Adressen ohne Weiterleitung. Ich würde so arbeiten, aber nur mit einem Zweitweg (Repository) für alles, was die Werkzeuge nicht können.

## Anliegen
### 1. "Wir haben gewählt: Erika hört als Vorsitzende auf, Tim übernimmt, Tobias wird Kassierer, ich bin 2. Vorsitzende, alle bis 2029, mit Rollen-Mailadressen."
- **Ergebnis:** möglich
- **Werkzeuge:** save_person 2x, assign_role 6x (1 Fehlversuch durch meinen Tippfehler: termEnd als String), list_content, get_content
- **Was passiert ist:** Personen angelegt, Rollen neu besetzt, "1. Vorsitzende" zu "1. Vorsitzender" umbenannt, neue Rolle "2. Vorsitzende" angelegt. Die Vorstandsseite zeigt Name, "Gewählt bis 2029" und Rollenadresse. Fehler: `erwartet Zahl, erhalten string at termEnd`.
- **Problem:** Das System prüft nicht, ob mailAlias schon vergeben ist: `vorstand` für zwei Rollen wäre ohne Warnung durchgegangen. Ich habe `vorstand2` und `kasse` erfunden; ob diese Adressen im Mailsystem existieren, erfährt man nicht. Das Rollen-ID `2-vorsitzende` ist unschön. Das Amt "Vorsitzender" wurde nicht mit rename_content angepasst (ID bleibt `vorsitz`, ok).
- **Umweg:** keiner
- **Was fehlen würde:** Eindeutigkeitsprüfung für mailAlias, Hinweis, ob die Adresse tatsächlich eingerichtet ist; Amtszeit-Beginn und Historie früherer Amtsinhaber.

### 2. "Beitragsordnung ab 2027 mit neuen Beträgen und Familienbeitrag."
- **Ergebnis:** teilweise
- **Werkzeuge:** save_fees 1x
- **Was passiert ist:** Tabelle ersetzt (48/33/80 EUR je Quartal, Passgebühr 10 EUR), Titel "ab 1. Januar 2027", Altwerte im Notizfeld.
- **Problem:** Es gibt kein Gültig-ab-Datum. Mit dem Veröffentlichen sind die neuen Beträge sofort live, obwohl sie erst ab 01.01.2027 gelten (heute ist der 02.12.2026). Ich habe das nur über den Text im Notizfeld entschärft. Eine zeitgesteuerte Veröffentlichung gibt es nicht. Der Familienbeitrag existierte schon als Zeile; Bedingungen ("ab 3 Mitgliedern") musste ich in den Kategorienamen schreiben.
- **Umweg:** Gültigkeit im Titel und in den Hinweisen
- **Was fehlen würde:** Feld "gültig ab", geplantes Veröffentlichen, mehrere Tabellen nebeneinander (alt/neu).

### 3. "Die Satzung und die Beitragsordnung brauche ich als PDF zum Download."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** request_upload 2x, upload 2x, save_document 2x, rename_content 2x (1x Fehler "Die ID passt schon.")
- **Was passiert ist:** Als Stand-in diente `elternbrief.pdf` (keine echte Satzung vorhanden). Dokument-ID wurde aus dem Titel gebildet: `satzung-des-tv-biefang-1912-e-v`, danach auf `satzung` umbenannt.
- **Problem:** Die automatische ID aus dem Titel ist hässlich. Nach dem rename_content bleibt die Datei trotzdem unter dem alten Namen `/media/satzung-des-tv-biefang-1912-e-v.pdf` erreichbar, die Adresse des PDFs folgt der ID nicht. Der Download-Link bleibt also lang. Bei einer neuen Satzungsfassung ersetzt man die Datei am besten über dieselbe ID (nicht geprüft). rename_content ohne newId meldet bei bereits passender ID einen Fehler statt "nichts zu tun".
- **Umweg:** ID beim Anlegen nicht wählbar, daher rename; die Datei-URL bleibt wie sie ist.
- **Was fehlen würde:** `id` beim Neuanlegen frei wählbar; Dateiname folgt der ID; Versionierung von Dokumenten ("Satzung Stand 2026").

### 4. "Impressum ändern: Der neue Vorsitzende ist jetzt verantwortlich."
- **Ergebnis:** teilweise
- **Werkzeuge:** save_page 1x
- **Was passiert ist:** Text des ersten Abschnitts ersetzt (Vertretung nach § 26 BGB, Verantwortlicher Tim Anders, Rollenadresse). Der Abschnitt des Fördervereins blieb als "Musterangaben aus der Vorlage" stehen.
- **Problem:** Das Live-Impressum enthielt vorher nur "Musterangaben aus der Vorlage. Vor der Veröffentlichung durch die echten Angaben ersetzen." Das ist ein rechtliches Problem (Anschrift, Registergericht und Registernummer fehlen immer noch), das die Werkzeuge nicht verhindern; es gibt keine Warnung beim Veröffentlichen von Platzhaltertext. Der Assistent hat Anschrift und Registerdaten nicht erfunden und nur das ergänzt, was die Persona sicher weiß. Die Pflichtseite lässt sich nicht umbenennen, was gewollt ist.
- **Umweg:** keiner; die Platzhalter müssen anderweitig nachgetragen werden
- **Was fehlen würde:** Prüfung auf Platzhalter ("Musterangaben") vor dem Veröffentlichen; strukturierte Impressumsfelder (Anschrift, Register, Verantwortlicher).

### 5. "Datenschutzerklärung ergänzen: Kontaktformular, Fotos, Betroffenenrechte."
- **Ergebnis:** möglich
- **Werkzeuge:** save_page 1x
- **Was passiert ist:** Drei Abschnitte angehängt; der Altteil (inklusive "Musterangaben aus der Vorlage") blieb unverändert.
- **Problem:** save_page ersetzt den ganzen Text, der alte Text musste zuerst mit get_content gelesen und wieder mitgeschickt werden (bei längeren Rechtstexten fehleranfällig). Kein Diff, kein Versionsstand "zuletzt geändert am" auf der Seite. Auch hier steht noch Platzhaltertext.
- **Umweg:** vollständigen Text neu senden
- **Was fehlen würde:** Anhängen/Einfügen eines Abschnitts statt Komplettersatz; "Stand: Datum" automatisch; Platzhalterprüfung.

### 6. "Ansprechperson Prävention wechseln. Aber ihre private Handynummer gehört da nicht hin."
- **Ergebnis:** möglich
- **Werkzeuge:** assign_role 1x, save_page 1x
- **Was passiert ist:** Rolle `kummerkasten` mit Sabine Keller besetzt, Seite Prävention umformuliert (Rollenadresse, Kummerkasten, Notruf-Hinweis). Sabines Eintrag enthält eine Telefonnummer; auf Kontakt- und Präventionsseite erscheint sie nicht (geprüft per curl).
- **Problem:** Dass die Nummer in den Daten liegt, aber nicht angezeigt wird, sieht man nur an der Vorschau. Die Pflichtseite Prävention nennt Personen nur im Fließtext, der nicht mit der Rolle verknüpft ist: Wechselt die Rolle, muss man den Text von Hand anpassen (doppelte Pflege).
- **Umweg:** Name im Seitentext
- **Was fehlen würde:** Seite, die die Rollenbesetzung automatisch einbindet; Hinweis, wo eine Telefonnummer öffentlich erscheint.

### 7. "Neuer Hauptsponsor mit Logo und Link; der alte rutscht eine Stufe tiefer."
- **Ergebnis:** möglich
- **Werkzeuge:** request_upload 1x, upload 1x, save_sponsor 2x
- **Was passiert ist:** Logo (`sponsor-logo.png`) hochgeladen, neuer Sponsor mit Stufe "main", Beispiel GmbH auf "partner". Sponsorenseite zeigt "Hauptsponsoren" und "Partner" getrennt, Logo mit Alt-Text = Firmenname.
- **Problem:** save_sponsor hat kein Alt-Text-Feld für Logos; der Alt-Text wird aus dem Namen gebildet (hier in Ordnung). Das Logo wurde nicht auf Format oder Größe geprüft. Das Autohaus Sommer und Beispiel GmbH sind beide Partner, die Reihenfolge innerhalb der Stufe ist nur über `order` steuerbar.
- **Umweg:** keiner
- **Was fehlen würde:** Alt-Text für Logos, Vertragslaufzeit (bis wann ist jemand Sponsor), Logo-Vorschau im Chat.

### 8. "Tischtennis stilllegen, dafür Leichtathletik anlegen."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** archive_content 2x, save_person 1x, assign_role 1x, save_department 1x
- **Was passiert ist:** Abteilung und Leitungsrolle Tischtennis archiviert, Leichtathletik mit neuer Leitungsrolle (Jana Roth) angelegt. Abteilungsseite listet nur noch Leichtathletik.
- **Problem:** Die Adresse /abteilungen/tischtennis/ liefert danach 404, es gibt keinen Hinweis "Abteilung ruht" und keine Weiterleitung. Max Mustermann steht nach wie vor auf der Kontaktseite als Trainer der 1. Damen (andere Rolle, nicht betroffen). Der Assistent musste selbst daran denken, auch die Leitungsrolle zu archivieren.
- **Umweg:** keiner
- **Was fehlen würde:** "Stilllegen" mit Hinweistext statt 404; Abhängigkeitsprüfung ("diese Abteilung hat noch Rollen und Trainingszeiten").

### 9. "Die Seite 'Mitglied werden' soll 'Mitgliedschaft' heißen, und die Adresse auch."
- **Ergebnis:** möglich mit Umweg
- **Werkzeuge:** save_page 1x, rename_content 1x
- **Was passiert ist:** Titel geändert, danach rename_content: `mitglied-werden` zu `mitgliedschaft`. Menü, Startseite und interne Links zeigen auf /mitgliedschaft/. Nach dem Veröffentlichen: /mitglied-werden/ 404, /mitgliedschaft/ 200.
- **Problem:** Die alte Adresse ist tot. Das Tool sagt es selbst ("die alte Adresse gilt nicht mehr"), bietet aber keine Weiterleitung an. Für Suchmaschinen, Flyer, QR-Codes und die gehackte Altseite ist das ein Problem; in der Beschreibung steht es nur als Nebensatz.
- **Umweg:** keiner
- **Was fehlen würde:** Weiterleitungstabelle (alt zu neu), automatisch bei rename_content.

### 10. "Menüstruktur ändern: 'Beiträge' unter 'Mitgliedschaft', Abteilungen im Hauptmenü ganz vorn."
- **Ergebnis:** nicht möglich
- **Werkzeuge:** save_page 2x mit zusätzlichen Feldern (`navLabel`, `redirectFrom`, `description`), get_content
- **Was passiert ist:** Antwort jedes Mal: `Keine Änderung: Der Inhalt war schon so gespeichert.` Das Menü ergibt sich offenbar aus Abschnitt (`section`) und `order`.
- **Problem:** Die Eingabe unbekannter Felder wird nicht abgelehnt, sondern ignoriert; die Meldung klingt, als sei alles in Ordnung. Man glaubt, das Feld sei gespeichert.
- **Umweg:** `section` und `order` einer Seite ändern, das verschiebt höchstens innerhalb der vorgegebenen Gruppen.
- **Was fehlen würde:** Menüverwaltung (Reihenfolge, Gruppen, Beschriftung); strikte Schemaprüfung mit Fehler bei unbekannten Feldern.

### 11. "SEO-Beschreibung und Seitentitel pro Seite setzen; Alt-Texte prüfen."
- **Ergebnis:** teilweise
- **Werkzeuge:** save_page (Probe, s. o.), curl auf Live
- **Was passiert ist:** Es gibt kein Feld für Meta-Description oder Seitentitel getrennt vom Seitentitel. Die Startseite hat eine feste Beschreibung, andere Seiten nicht prüfbar/änderbar. Alt-Texte sind bei Bildern in Beiträgen/Mannschaften vorhanden (save_news und save_team verlangen `alt`, das ist gut), Logos der Sponsoren bekommen den Firmennamen. Das Kopf-Logo hat `alt=""` beziehungsweise "Startseite".
- **Problem:** Prüfen geht nur über die HTML-Ausgabe der Vorschau, nicht über ein Werkzeug (das wäre für eine Redakteurin ohne curl nicht möglich).
- **Umweg:** keiner
- **Was fehlen würde:** Felder `seoTitle` und `seoDescription` je Seite/Beitrag; ein Werkzeug "Barrierefreiheitsbericht" (fehlende Alt-Texte, leere Überschriften).

### 12. "Weiterleitung von den alten Joomla-Adressen, und: Wer hat eigentlich was wann geändert? Eine Änderung von Gisela oder Kevin muss ich zurückdrehen können."
- **Ergebnis:** nicht möglich
- **Werkzeuge:** get_preview 1x, list_drafts 3x
- **Was passiert ist:** get_preview listet nur die offenen Änderungen im eigenen Entwurf ("Seite: Impressum (impressum)"), ohne Autor, Zeit oder Diff. Nach dem Veröffentlichen zeigt list_drafts die Entwürfe der anderen mit "0 Änderung(en)". Es gibt keine Vergangenheit: kein Verlauf, kein Zurücksetzen auf eine frühere Version, keine Weiterleitungen für alte Joomla-Pfade.
- **Problem:** Gerade das war meine Hauptforderung (Nachvollziehbarkeit). Die Doppelmeldungen in get_preview ("Rolle: 2. Vorsitzende" zweimal, "Kassierer" zweimal) zeigen außerdem, dass die Liste nicht nach Eintrag zusammenfasst.
- **Umweg:** Nur über das Repository (Git) außerhalb der Werkzeuge; das ist für Redakteure keine Lösung.
- **Was fehlen würde:** Verlaufswerkzeug (Wer/Was/Wann, Diff je Eintrag), `revert_change`, Weiterleitungsliste, Änderungsprotokoll für den Vorstand (DSGVO-Rechenschaft).

## Muster und Auffälligkeiten
- Unbekannte Eingabefelder werden ohne Fehler ignoriert; die Rückmeldung "Keine Änderung" ist irreführend.
- Das Umbenennen (rename_content) bricht öffentliche Adressen ohne Weiterleitung; mit Dateien (PDF) bleibt der alte Dateiname bestehen.
- Neuanlegen erzeugt IDs aus Titeln (`satzung-des-tv-biefang-1912-e-v`, `2-vorsitzende`); eine Wunsch-ID ist nur über einen zweiten Schritt möglich.
- Das Ändern einer Rolle (assign_role) ersetzt Listen komplett; "Listen werden ganz ersetzt" ist beschrieben, aber ein Tippfehler bei people löscht Personen stillschweigend.
- Keine Prüfung auf Platzhaltertexte ("Musterangaben aus der Vorlage") beim Veröffentlichen, auch nicht bei Pflichtseiten.
- Fehlermeldungen von Zod-Validierung sind verständlich; "Die ID passt schon." ist es nicht.
- Redaktionsregeln (Minderjährige, Telefonnummern, Helferlisten) kamen hier nur bei der Prävention zum Tragen; Telefonnummer der Ansprechperson blieb unveröffentlicht, ohne dass das eigens bestätigt wurde. Es gab keine Fotos von Minderjährigen in meinen Anliegen.
- Die Vorschau-Seite enthält ein Skript, das den lokalen Dateipfad des Preview-Builds im HTML-Quelltext preisgibt (nur Vorschau, nicht Live).
- Der Entwurf ist je Person getrennt; ein gemeinsamer Stand mit anderen Redakteuren wird nicht sichtbar, solange niemand veröffentlicht.

## Nicht abgedeckte Bereiche
| Bereich | konkreter Wunsch | Wichtigkeit | Ausweg heute |
|---|---|---|---|
| Änderungshistorie | Wer hat was wann geändert, mit Diff | hoch | keiner über die Werkzeuge |
| Rückgängig | Einzelne Änderung eines anderen Redakteurs zurücknehmen | hoch | von Hand neu schreiben, falls man den alten Stand kennt |
| Weiterleitungen | alte Joomla-Adressen und umbenannte Seiten | hoch | keiner |
| Navigation | Menügruppen, Reihenfolge, Beschriftung | mittel | `section`/`order` einer Seite |
| SEO | Seitentitel und Meta-Description je Seite | mittel | keiner |
| Barrierefreiheit | Prüfung auf fehlende Alt-Texte, Logo-Alt | mittel | HTML der Vorschau von Hand lesen |
| Gültig-ab | Beiträge/Satzung erst zum Stichtag live | hoch | Text im Titel; sofort live |
| Rechtstexte | Platzhalterprüfung, "Stand"-Datum, strukturiertes Impressum | hoch | von Hand |
| Eindeutige Mailadressen | Prüfung und Anlage der Rollenadressen | mittel | Absprache mit Mailadmin |
| Abteilung stilllegen | Hinweis statt 404 | niedrig | archive_content |

## Veröffentlicht
Auf ausdrückliche Bestätigung der Persona wurde der gesamte Entwurf (25 Änderungen) mit publish_draft veröffentlicht: neuer Vorstand (1. Vorsitzender Tim Anders, Kassierer Tobias Wendt, 2. Vorsitzende Sandra Yilmaz, alle bis 2029), Beitragstabelle ab 2027, Dokumente Satzung und Beitragsordnung 2027 (Platzhalter-PDF), Impressum (nur Abschnitt Turnverein), Datenschutz (drei neue Abschnitte), Prävention mit Sabine Keller, Hauptsponsor Energie Niederrhein GmbH, Abteilung Tischtennis archiviert und Leichtathletik angelegt, Seite "Mitgliedschaft" (neue Adresse) und ein Beitrag zum neuen Vorstand. Live geprüft: Vorstand, Beiträge, Mitgliedschaft und Leichtathletik 200; /mitglied-werden/ und /abteilungen/tischtennis/ 404. Nichts wurde verworfen; mein Entwurf ist leer. Offen: Impressum Förderverein und die alte Musterzeile in der Datenschutzerklärung enthalten weiter Platzhaltertext, die Satzung und die Beitragsordnung sind mit dem Beispiel-PDF `elternbrief.pdf` gefüllt und müssten durch die echten Dateien ersetzt werden.
