# tvb-content

Inhalte der Website des TV Biefang 1912 e.V. Bearbeitet wird über Claude (MCP-Server), nicht von Hand.

- `main` ist die Live-Seite, `draft/<name>` die Entwürfe.
- `.github/workflows/build.yml` prüft und baut jeden Stand mit dem Code von `tvb-site` (main) und lädt ihn zu Cloudflare Pages hoch.
- Einrichtung und Zugänge: `docs/runbooks/hosting-setup.md` in `tvb-site`.
