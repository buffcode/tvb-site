# Einrichtung: GitHub, Cloudflare Pages und Online-Vorschau

Bringt die Website online (Phase 1 und 2 aus `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md`).
Danach baut GitHub jeden Stand von `tvb-content` und lädt ihn zu Cloudflare Pages hoch: `main` als Live-Seite,
jeder Entwurf als eigene Vorschau hinter einer Anmeldung. Bearbeitet wird weiterhin über den lokalen MCP-Server.

Konten in dieser Phase: GitHub `buffcode`, Cloudflare-Konto von meeva. Später gehen beide an Konten des Vereins.
Platzhalter: `<owner>` = GitHub-Konto (`buffcode`), `<host>` = Adresse des Pages-Projekts (z. B. `tvb-site.pages.dev`).

**Reihenfolge:** Erst muss `main` von `tvb-site` auf GitHub den Stand mit `schema/src/cli/pages-target.ts` haben
(Schritt 1). Der Build von `tvb-content` holt den Code von dort; vorher schlägt er fehl.

## 1. Code-Repo `tvb-site` auf GitHub

```bash
gh repo create <owner>/tvb-site --public --source . --remote github --push
```

Ruleset für `main`: GitHub → `tvb-site` → Settings → Rules → Rulesets → New branch ruleset.
- Ziel: Default branch.
- „Require a pull request before merging“ an.
- „Require status checks to pass“ an, Checks `check` und `e2e`.
- „Block force pushes“ an.

Die CI (`.github/workflows/ci.yml`) läuft danach bei jedem Pull Request und jedem Push auf `main`.

## 2. Inhalts-Repo `tvb-content`

```bash
npm run seed:content -- ../tvb-content
gh repo create <owner>/tvb-content --private --source ../tvb-content --push
```

`tvb-content` enthält die Inhalte aus `content-template/` und den Workflow `.github/workflows/build.yml`.

## 3. Cloudflare anmelden und Pages-Projekt anlegen

`wrangler` braucht keine Installation, `npx` lädt es.

```bash
npx wrangler login          # öffnet den Browser; mit dem meeva-Konto anmelden und „Allow“ klicken
npx wrangler whoami         # zeigt Konto und Account-ID; die ID für Schritt 5 notieren
npx wrangler pages project create tvb-site --production-branch main --force
```

`--force` ist hier nötig und nur einmal: Wrangler leitet `pages project create` sonst auf das neue „Pages als Teil
von Workers“ um, und diese Umleitung scheitert im Workspace-Repo („application detection … root of a workspace“).
Wir brauchen das klassische Pages (Direkt-Upload, Vorschau pro Branch, Access für Vorschauen). Alle späteren Befehle,
auch `pages deploy` im Workflow, laufen danach ohne `--force` direkt gegen das Projekt.

Die Ausgabe nennt die Adresse des Projekts, meist `tvb-site.pages.dev`. Ist der Name schon vergeben,
hängt Cloudflare eine Endung an (z. B. `tvb-site-abc.pages.dev`); genau diese Adresse ist `<host>`.

## 4. API-Token nur für Pages

Cloudflare-Dashboard → rechts oben Profil → My Profile → API Tokens → Create Token → Custom token.
- Name: `tvb-content Pages deploy`.
- Permissions: `Account` · `Cloudflare Pages` · `Edit`. Sonst nichts.
- Account Resources: nur das meeva-Konto.
- Token kopieren, er wird nur einmal angezeigt.
- Ablauf notieren: Cloudflare schlägt ein Jahr vor (eingerichteter Token: gültig bis 03.12.2027). Vor Ablauf einen neuen
  Token anlegen und mit `gh secret set CLOUDFLARE_API_TOKEN` ersetzen, sonst schlagen alle Builds beim Hochladen fehl.
- Den Token nie in einen Chat oder ein Ticket kopieren; er geht nur in Schritt 5 an GitHub.

## 5. Secrets und Variablen in `tvb-content`

```bash
gh secret set CLOUDFLARE_API_TOKEN --repo <owner>/tvb-content     # in einem eigenen Terminal: fragt den Token verdeckt ab
gh secret set CLOUDFLARE_ACCOUNT_ID --repo <owner>/tvb-content    # Account-ID aus Schritt 3
gh variable set SITE_REPOSITORY --repo <owner>/tvb-content --body <owner>/tvb-site
gh variable set PAGES_PROJECT --repo <owner>/tvb-content --body tvb-site
gh variable set PAGES_HOST --repo <owner>/tvb-content --body <host>
gh variable set SITE_NOINDEX --repo <owner>/tvb-content --body 1
```

`SITE_NOINDEX=1` hält Suchmaschinen fern, bis die Seite offiziell startet. Zum Livegang auf `0` setzen.

Ersten Build anstoßen: `gh workflow run build --repo <owner>/tvb-content --ref main`, dann
`gh run watch --repo <owner>/tvb-content`. Danach zeigt `https://<host>/` die Seite.

## 6. Vorschauen hinter eine Anmeldung legen

Falls Zero Trust im Konto noch nie benutzt wurde: https://one.dash.cloudflare.com öffnen, Team-Namen wählen
(erscheint auf der Anmeldeseite) und den Plan **Free** (bis 50 Personen) nehmen.

Cloudflare-Dashboard → Workers & Pages → `tvb-site` → Einstellungen → Allgemeines → **Vorschau-Zugriff** → aktivieren.
Cloudflare legt dafür die Access-Anwendung „tvb-site - Cloudflare Pages“ für alle Vorschau-Adressen (`*.<host>`)
und die Richtlinie „Cloudflare Pages Preview URLs“ an. Anmeldeseite: `tvb-site-pages.cloudflareaccess.com`.

Zero Trust → Access → Richtlinien → „Cloudflare Pages Preview URLs“ → Bearbeiten:
- Aktion `Allow`, Einschließen → `Emails`: **jede Adresse einzeln eintippen und mit Enter bestätigen**, sodass je Adresse
  ein eigenes Kästchen entsteht. Mehrere Adressen in einem Feld (mit Komma) gelten als eine einzige, falsche Adresse.
- Danach mit dem Richtlinien-Test prüfen: die Adresse muss „Allowed“ ergeben.
- Login-Methode `One-time PIN` (Zero Trust → Einstellungen → Authentifizierung).
- Sitzungsdauer der Anwendung: `1 month`.

Gegenprobe: `curl -sI https://draft-<name>.<host>/` antwortet mit `302` auf die Anmeldeseite, `curl -sI https://<host>/` mit `200`.

**Kein Code per E-Mail?** Für Adressen, die die Richtlinie nicht erlaubt, zeigt die Anmeldeseite trotzdem die Code-Eingabe,
verschickt aber nichts. Taucht in der Nachrichtenablaufverfolgung des eigenen Mailservers gar keine Mail von Cloudflare auf,
liegt es an der Richtlinie (Schreibweise, Kästchen), nicht am Postfach. Kommt die Mail dagegen in der Ablaufverfolgung vor,
den Absender `noreply@notify.cloudflare.com` beim Mailserver erlauben.

Die Live-Seite `https://<host>/` bleibt öffentlich.

## 7. Lokalen MCP-Server mit `tvb-content` verbinden

Der lokale Inhalts-Stand (`.poc/content`) muss dieselbe Geschichte wie `tvb-content` haben, sonst lehnt GitHub
das Veröffentlichen ab. Am einfachsten neu anlegen.

**Achtung:** `--reset` löscht `.poc` samt aller offenen Entwürfe. Wer einen Entwurf behalten will, sichert ihn
vorher (`git -C .poc/content bundle create ../poc-backup.bundle --all`).

```bash
npm run poc:init -- --reset
git -C .poc/content remote add origin https://github.com/<owner>/tvb-content.git
git -C .poc/content fetch origin
git -C .poc/content reset --hard origin/main
```

**Schreibrecht nur für Inhalte:** Der MCP-Server soll nicht mit deinem vollen GitHub-Zugang schieben. Ein Entwurfs-Branch
mit geänderter `.github/workflows/build.yml` könnte sonst die Cloudflare-Secrets lesen und auf die Live-Seite deployen.
Deshalb einen Fine-grained Personal Access Token anlegen: GitHub → Settings → Developer settings → Fine-grained tokens →
Generate new token.
- Repository access: nur `<owner>/tvb-content`.
- Permissions: `Contents` · `Read and write`. **Kein** `Workflows`; GitHub lehnt dann jeden Push ab, der Workflow-Dateien ändert.
- Ablauf: 90 Tage.

Ist `gh` als Git-Anmeldung für github.com eingerichtet (`git config --global --get-all credential.https://github.com.helper`),
würde Git sonst mit dem vollen `gh`-Zugang schieben. Deshalb bekommt nur `.poc/content` eine eigene Anmeldedatei:

```bash
git -C .poc/content config --local --add credential.https://github.com.helper ""
git -C .poc/content config --local --add credential.https://github.com.helper "store --file=$HOME/.config/tvb-content/git-credentials"
git -C .poc/content config --local credential.https://github.com.useHttpPath true
mkdir -p ~/.config/tvb-content && chmod 700 ~/.config/tvb-content
```

Den Token in einem eigenen Terminal speichern (wird verdeckt abgefragt):

```bash
read -rs T; printf 'https://<owner>:%s@github.com/<owner>/tvb-content.git\n' "$T" > ~/.config/tvb-content/git-credentials; chmod 600 ~/.config/tvb-content/git-credentials; unset T
```

Prüfen: `GIT_TERMINAL_PROMPT=0 git -C .poc/content push --dry-run origin main` meldet „Everything up-to-date“.
Der MCP-Server fragt nie nach: ohne gespeicherten Token schlägt der Push nach höchstens 30 Sekunden fehl,
und `get_preview` meldet das. Der Token läuft nach 90 Tagen ab; dann neu anlegen und die Datei neu schreiben.

Dann in der MCP-Konfiguration zwei Variablen ergänzen (Claude Code):

```bash
claude mcp remove tvb-website -s local
claude mcp add tvb-website -s local \
  --env TVB_EDITOR='Erika Muster <erika@example.org>' \
  --env TVB_CONTENT_REMOTE='https://github.com/<owner>/tvb-content.git' \
  --env TVB_PAGES_HOST='<host>' \
  -- node "$PWD/mcp/src/main.ts"
```

Ab jetzt:
- Jede Änderung landet als Commit auf `draft/<name>` in `tvb-content`; GitHub baut die Vorschau
  `https://draft-<name>.<host>/` (Anmeldung mit Code per E-Mail).
- `publish_draft` schiebt den Stand zuerst auf `main` von `tvb-content`, dann baut GitHub die Live-Seite.
- `get_preview` meldet, wenn das Hochladen zu GitHub fehlgeschlagen ist. Ob der Pages-Build online geklappt hat, zeigt
  nur GitHub → `tvb-content` → Actions; der MCP-Server prüft das erst in Phase 4.
- `npm run poc` läuft für Uploads und die lokale Prüfung vor `publish_draft` weiter.

## 8. Person freischalten oder sperren (Admin)

Zero Trust → Access → Richtlinien → „Cloudflare Pages Preview URLs“ → Bearbeiten → bei `Emails` die Adresse als
eigenes Kästchen hinzufügen (eintippen, Enter) oder entfernen → Speichern → mit dem Richtlinien-Test prüfen.
Wirkt bei der nächsten Anmeldung.

## Prüfen

- GitHub → `tvb-site` → Actions: `ci` grün.
- GitHub → `tvb-content` → Actions: `build` grün für `main`.
- `curl -sI https://<host>/ | grep -i x-robots-tag` zeigt `noindex`.
- Eine Änderung über Claude erscheint nach ein bis zwei Minuten in der Vorschau, nach `publish_draft` auf der Live-Seite.
