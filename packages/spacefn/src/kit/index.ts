/**
 * `spacefn/ui/kit`: the Kit for Pages. Each `Ui.<name>(h, options)` draws a
 * component on a typed `h` builder and returns it, so calls keep chaining:
 *
 * ```ts
 * import { Ui } from "spacefn/ui/kit";
 *
 * Ui.button(h, { variant: "outline" }).on("click", Msg.Cancelled()).children("Cancel");
 * ```
 *
 * Its styles are `spacefn/ui/kit.css`; each App's own `theme.css` overrides
 * the default Theme.
 */
export * as Ui from "./ui.ts";
export type { IconName } from "./icons/names.ts";
export type { H } from "./core/effect.ts";
export { themeScript, type Scheme } from "./components/theme-toggle/theme-toggle.ts";
