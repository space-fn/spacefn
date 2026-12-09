# Diagrams use our own parser and renderer, not Mermaid

Theming Mermaid meant overriding its output after it drew (id-scoped CSS beaten with `!important`, boxes redrawn in JS, a full redraw on every theme toggle), and each fix left contrast gaps in other diagram types. So spacefn-diagram reads a documented subset of Mermaid syntax for all 22 diagram types with its own parser, lays out graphs with @dagrejs/dagre, and draws SVG in the browser that carries only classes, coloured by **Prose** from the **Theme**'s tokens. It is written with Effect for robustness: Schema-typed trees, tagged parse errors with line numbers, and services for what differs between browser and tests (text measuring). Mermaid stays until every type is covered, then is removed in one switch.

## Considered options

- Keep Mermaid and override it: no parser or layout to write, but every Mermaid release and every diagram type needs new overrides, and colours are baked in at draw time.
- Mermaid's parsers with our renderer: its public parser package covers only the newer types; flowchart, sequence, class, state and ER parsers are internal APIs and need a DOM to load.
- Rendering when building (as ADR 0035 does for Markdown): no diagram script for readers, but chosen against so diagrams in Markdown that isn't built still draw.
- elkjs for layout: better nested groups, but about 1.4 MB for the browser to download.
