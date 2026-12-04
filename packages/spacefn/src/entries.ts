/**
 * Each App's `entry.ts`, by App name, loaded when asked: how `testApp(App)`
 * finds the App it boots. The spacefn Vite plugin (`configs/vite.ts`)
 * replaces this module with the Stack's own entries, so this file only runs
 * when the plugin is missing.
 */
export const entries: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>> = {};
