# Plan: own diagram renderer

## Context

Replace Mermaid with **spacefn-diagram**: our own parser and SVG renderer for all 22 Mermaid diagram types, drawn in the browser. See [ADR 0036](../adr/0036-own-diagram-renderer.md) and the **Diagram** term in the glossary.

Settled in the grill:

- A documented subset of Mermaid syntax per type; anything else is an error naming the line. Styling directives (`classDef`, `style`, `%%{init}%%`) are ignored.
- Box-and-arrow types are laid out with `@dagrejs/dagre`.
- The SVG carries classes only. Prose colours them from the Theme's `light-dark()` tokens, so dark mode needs no redraw. The `--docs-diagram-*` tokens move into the Kit.
- Package `packages/diagram`, named `spacefn-diagram`, built to a browser script that the docs reader serves (like Mermaid today) and that Pages importing `.md` load too.
- Tests: Bun/vitest tests per type's parser (source → typed tree, errors with line numbers), plus a gallery page that is also the light/dark visual check. No SVG snapshots.
- Rollout: all 22 types first, then one switch that removes Mermaid.
- Graph edges (flowchart, class, state, ER, requirement, C4) default to smoothstep: right-angled runs through dagre's waypoints with rounded corners. Front matter `config.flowchart.curve` picks bezier (Mermaid's curved names such as `basis`) — the one config key read. Our own routing, not `@xyflow/system`, whose paths ignore dagre's waypoints and pull in d3.
- The five reported contrast problems (kanban light, architecture dark, treemap both, radar light, gantt labels) are fixed by the new renderer, not patched in Mermaid.

**Effect.** Written with Effect 4 (the repo's `effect` catalog version) wherever it helps robustness:

- Each type's tree is an Effect Schema (tagged classes), so parsed and laid-out data is typed and checked.
- Parse errors are tagged errors with line and column; `render` fails with them instead of throwing.
- Text measuring is a service: canvas in the browser, fixed widths in tests.
- The pipeline per diagram is `parse → layout → draw` as `Effect`s. Hot loops (tokenizing lines, walking nodes) stay plain synchronous code returning `Result`, so parsing stays fast.
- The browser bundle's size is measured in wave 1; if Effect makes it unreasonable (well over Mermaid's 5.5 MB would be absurd; aim for under 300 KB minified), stop and revisit.

## Adding a type

Wave 1 settled the shape every type follows. Read `src/types/flowchart/` as the example.

- `src/types/<type>/parse.ts`: `parse(source: Source) → Result<Tree, ParseError>`. Use `scan`'s lines (`text`, `number`, `indent`, `column`), `label()` for display text and `fail(line, message, offset)` for errors. The tree is a `Schema.TaggedClass`; drafts may be mutable while parsing.
- `src/types/<type>/draw.ts`: `Effect.fn` that yields `TextMeasure`, lays out (dagre through `layoutGraph`, or by hand for charts and timelines) and returns `frame({ type, title, width, height, defs, body })`. Use `el`, `textBlock`, `curve`, `polygon`. **Classes only**: never `fill`, `stroke` or `style` attributes (the shared test asserts this). Colours come from `--docs-diagram-*` (fill/stroke 1–5, section, note, line, label, text); radii from `--radius`.
- `src/types/<type>/index.ts`: `diagramType({ keywords, parse, draw })`.
- `src/types/<type>/<type>.css`, scoped under `.diagram-<type>`, imported with one line in `src/diagram.css`.
- `src/types/<type>/<type>.test.ts`: parser tests (tree, ignored directives, error line and column) and one draw test that asserts the classes and no inline colours. Helpers in `test/helpers.ts`.
- `src/types/<type>/sample.mmd`: a sample using most of the subset; the gallery picks it up (`pnpm --dir packages/diagram gallery`, or the `diagram-gallery` launch config) with a light/dark toggle.
- One line in `src/types/index.ts`. That line and the `@import` in `diagram.css` are the only shared lines; parallel branches add theirs and the wave's merge resolves them.

Per-type layout: `packages/diagram/src/types/<type>/` holds `parse.ts`, `draw.ts` (layout + SVG), `<type>.css` and `<type>.test.ts`. The registry (`src/types/index.ts`) gets one line per type; parallel branches merge those lines by hand.

## Waves

Wave 1 (the shared core, proven end to end on one type)

1. Core + flowchart → flowchart tests pass, bundle size measured, flowchart draws in light and dark on the gallery. Status: done (9ecb6c1e). Browser bundle 160 KB minified, 53 KB gzipped. The gallery lives in `packages/diagram/gallery` (vite), not the docs; the `--docs-diagram-*` tokens stay in Prose and `diagram.css` reads them. No side-by-side with Mermaid.

Wave 2 (parallel)

2. Graph types: class, state, ER, requirement → tests pass, each draws on the gallery in light and dark. Status: done (ec789287)
3. Time and sequence: sequence, journey, gantt (readable labels), timeline → same. Status: done (3f9c5e22, merged 120f6e6a)
4. Structure: gitgraph, mindmap, kanban, block, C4, architecture → same. Status: done (9641434e)
5. Charts: pie, quadrant, xychart, sankey, packet, treemap, radar → same. Status: done (a908b01f)
   5b. Edge styles: smoothstep by default, bezier from front matter → routing tests pass, every graph type draws right-angled edges in light and dark. Status: done (2bfdbbab)

Wave 3

6. The switch: the reader draws `mermaid` blocks with spacefn-diagram; remove the mermaid dependency, its asset, themeCSS and every override in reader.js; Pages importing `.md` load it; the gallery becomes a reference page listing each type's accepted syntax; ADR 0035's note updated → no Mermaid code left, the 13 existing docs diagrams draw. Status: done (305cae67, 20e97712, 8916432b, 5821e517, f3708c14, 98df0761). The gallery stays as the dev check; the reference page is `content/7-reference/6-diagrams.md`, drawn from each type's sample. Deferred: Pages importing `.md` don't draw diagrams yet (they never did with Mermaid); it needs spacefn's client to load spacefn-diagram.

Wave 4

7. Final check: `pnpm check`, `pnpm test`, all 22 types in light and dark, including the five contrast cases. Status: done (pnpm check and pnpm test pass; 22 types drawn on the reference page in light and dark)

Landing: merge
