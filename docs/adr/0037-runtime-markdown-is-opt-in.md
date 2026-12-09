# Runtime Markdown is an opt-in entry, untrusted by default

Docs sites and `.md` imports render when building (ADR 0035), but Apps also show Markdown that arrives at runtime: comments, issues, a CMS's pages. `spacefn-docs/markdown` renders it on a request, in a Worker or on Bun, with the same renderer as the build, so the two never drift. It is a separate entry: an App that doesn't import it ships none of it, and one that does ships Shiki's core with its JavaScript regex engine (no WebAssembly) and only the languages it lists, about 150 KiB gzipped with TypeScript. It treats Markdown as untrusted unless told otherwise, and cleans it with its own allow-list of bare tags rather than a sanitizer library, since Markdown's output is a small, known set of tags.

## Considered options

- Rendering everything at build time only: keeps Workers small, but leaves user content to a second Markdown library that renders differently.
- A general HTML sanitizer (DOMPurify, sanitize-html): handles any HTML, but needs a DOM or a large parser in the Worker, for HTML the allow-list already shows as text.
- Extensions by name (`extensions: { mention: … }`): free-form keys (ADR 0029). They are declared values, `Markdown.inline(…)` and `Markdown.fence(…)`, passed as a list.
