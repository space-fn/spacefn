// The web App's toasts. Ui.Shell.view draws them, and a Page's subscriptions spread
// Ui.Shell.expire over them so each closes after 5 seconds.
import { Schema } from "effect";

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
