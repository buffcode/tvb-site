# TV Biefang 1912 – Website

Code of the static website of TV Biefang 1912 e.V.: content schemas, Astro site and (later) the MCP server.
Design and decisions: `docs/superpowers/specs/2026-11-30-website-reboot-design.md`.

## Layout

| Path                | Content                                                                            |
| ------------------- | ---------------------------------------------------------------------------------- |
| `schema/`           | zod schemas, Markdown subset, content loader, `validate` command                   |
| `site/`             | Astro site; reads content from `CONTENT_DIR`                                       |
| `content-template/` | Fictional sample content in the layout of the `tvb-content` repo, with `AGENTS.md` |
| `docs/`             | Specs, plans, runbooks, research                                                   |

## Commands

```bash
npm install                         # Node 26 (.nvmrc), npm 12; install scripts need approval
npm test                            # unit tests (schema, site views, build failure)
npm run validate -- <dir>           # validate a content directory (default: content-template)
npm run build                       # build the site from CONTENT_DIR (default: content-template)
npm run e2e                         # Playwright + axe against the built site
npm run lint && npm run typecheck   # also run by the pre-push hook
```

Build against real content: `CONTENT_DIR=../tvb-content npm run build`.
