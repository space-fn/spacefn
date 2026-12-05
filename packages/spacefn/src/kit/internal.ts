/**
 * `spacefn/internal/kit`: what the Vite plugin needs from the Kit, by name,
 * since infra doesn't reach the core with relative imports.
 */
export { ICON_SPRITE } from "./core/node.ts";
export { showcase } from "./showcase/page.ts";
export { SPACE_PATH, spaceHome, type SpaceTool } from "./showcase/home.ts";
export { THEME_TOKENS } from "./showcase/tokens.ts";
export { THEME_PATH } from "./showcase/editor.ts";
export { KIT_MESSAGES } from "./lang.ts";
export { I18N_PATH, i18nPage, type I18nPageData, type LangGap } from "./showcase/i18n.ts";
