# TV Biefang 1912 – Website

Code of the static website of TV Biefang 1912 e.V.: content schemas, Astro site and (later) the MCP server.
Design and decisions: `docs/superpowers/specs/2026-11-30-website-reboot-design.md`.

## Layout

| Path                | Content                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `schema/`           | zod schemas, Markdown subset, content loader, `validate` command                            |
| `site/`             | Astro site; reads content from `CONTENT_DIR`                                                |
| `content-template/` | Fictional sample content in the layout of the `tvb-content` repo, with `AGENTS.md`          |
| `mcp/`              | MCP server (proof of concept, stdio): tools for all content types, edited in a draft branch |
| `poc/`              | Local stand-in for CI, hosting and upload: builds and serves preview and live               |
| `docs/`             | Specs, plans, runbooks, research                                                            |

## Commands

```bash
npm install                         # Node 26 (.nvmrc), npm 12; install scripts need approval
npm test                            # unit tests (schema, site views, build failure)
npm run validate -- <dir>           # validate a content directory (default: content-template)
npm run build                       # build the site from CONTENT_DIR (default: content-template)
npm run e2e                         # Playwright + axe against the built site
npm run lint && npm run typecheck   # also run by the pre-push hook
npm run poc:init                    # local content repo for the MCP demo in .poc/
npm run poc                         # rebuild and serve live (4410), preview (4411), upload (4412)
npm run mcp                         # MCP server on stdio (needs TVB_EDITOR="Name <email>")
```

Demo of the editing process: docs/runbooks/poc-demo.md.

Build against real content: `CONTENT_DIR=../tvb-content npm run build`. `SITE_PREVIEW=1` builds a preview: scheduled posts (`publishAt` after today) show with a badge instead of being left out; poc sets it for draft previews only.
