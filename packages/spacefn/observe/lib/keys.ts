// Keyboard: 1–4 pick the window, Escape closes what is open. Screens are on
// access keys (see screens.ts).
import { HtmlSubscription } from "effect/ui/html";

import { windows } from "./screens.ts";

/** `1`–`4` pick the window, and `Escape` sends `close` when given. */
export const keys = <Msg, Close = never>(pick: (hours: number) => Msg, close?: Close) =>
	HtmlSubscription.shortcuts<
		readonly { key: string; message: Msg | Close; whileTyping?: boolean }[]
	>([
		...windows.map((window, i) => ({ key: String(i + 1), message: pick(window.hours) })),
		...(close === undefined ? [] : [{ key: "Escape", message: close, whileTyping: true }]),
	]);
