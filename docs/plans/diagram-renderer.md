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
- The five reported contrast problems (kanban light, architecture dark, treemap both, radar light, gantt labels) are fixed by the new renderer, not patched in Mermaid.

**Effect.** Written with Effect 4 (the repo's `effect` catalog version) wherever it helps robustness:

- Each type's tree is an Effect Schema (tagged classes), so parsed and laid-out data is typed and checked.
- Parse errors are tagged errors with line and column; `render` fails with them instead of throwing.
- Text measuring is a service: canvas in the browser, fixed widths in tests.
- The pipeline per diagram is `parse → layout → draw` as `Effect`s. Hot loops (tokenizing lines, walking nodes) stay plain synchronous code returning `Result`, so parsing stays fast.
- The browser bundle's size is measured in wave 1; if Effect makes it unreasonable (well over Mermaid's 5.5 MB would be absurd; aim for under 300 KB minified), stop and revisit.

Per-type layout: `packages/diagram/src/types/<type>/` holds `parse.ts`, `draw.ts` (layout + SVG), `<type>.css` and `<type>.test.ts`. The registry (`src/types/index.ts`) gets one line per type; parallel branches merge those lines by hand.

## Waves

Wave 1 (the shared core, proven end to end on one type)

1. Core + flowchart: packages/diagram with the line-aware parser base, Schema trees, tagged errors, the SVG builder, the text-measure service, dagre layout, the registry and a browser build; flowchart parse, layout and draw; diagram tokens and `diagram.css` in the Kit; a dev gallery page in the docs → flowchart tests pass, bundle size measured, flowchart draws in light and dark on the gallery next to Mermaid's. Status: todo

Wave 2 (parallel) 2. Graph types: class, state, ER, requirement → tests pass, each draws on the gallery. Status: todo 3. Time and sequence: sequence, journey, gantt (readable labels), timeline → same. Status: todo 4. Structure: gitgraph, mindmap, kanban, block, C4, architecture → same. Status: todo 5. Charts: pie, quadrant, xychart, sankey, packet, treemap, radar → same. Status: todo

Wave 3 6. The switch: the reader draws `mermaid` blocks with spacefn-diagram; remove the mermaid dependency, its asset, themeCSS and every override in reader.js; Pages importing `.md` load it; the gallery becomes a reference page listing each type's accepted syntax; ADR 0035's note updated → no Mermaid code left, the 13 existing docs diagrams draw. Status: todo

Wave 4 7. Final check: `pnpm check`, `pnpm test`, all 22 types in light and dark, including the five contrast cases. Status: todo

Landing: merge
