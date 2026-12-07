// The web App's toasts. Ui.shell draws them, but keeps each until it's dismissed: a Page
// runs ExpireToast beside the toast it shows, and dismisses that toast when it ends.
import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

export const Toast = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	variant: Schema.Literals(["success", "error"]),
});
export type Toast = typeof Toast.Type;

let count = 0;
export const toast = (title: string, variant: Toast["variant"]): Toast => ({
	id: String(++count),
	title,
	variant,
});

/** Ends 5 seconds after it starts: map it to the Page's own Message that drops toast `id`. */
export const ExpireToast = Command.make("ExpireToast", { args: { id: Schema.String } }, ({ id }) =>
	Effect.as(Effect.sleep("5 seconds"), id),
);
