# Docs sites render when building and wear the App's Theme

An App can serve folders of Markdown as **Docs sites** (`Docs.make(name, { dir })` in `infra/`, mounted by a route file). They are rendered by `space gen` and `space build` into `.space/`, never on a request, so spacefn-docs (Shiki, the Markdown parser) stays a dev dependency and no Worker ships it; `.md` imports in Pages render the same way through spacefn's Vite plugin. The reader takes its colours from the App's `theme.css`, inlined while building, with its docs-only tokens derived from the Kit's, so one Theme and one editor at `/__space/ui` style both; and it serves Mermaid and its icons itself rather than from a CDN (until ADR 0036's own renderer replaces Mermaid).

## Considered options

- Rendering on each request: simpler, but puts Shiki in every Worker bundle and makes spacefn-docs a runtime dependency.
- A separate docs theme file and editor: no coupling to the Kit, but two places to change an App's look, and Markdown in Pages would drift from Markdown in the reader.
