import { Effect, Schema } from "effect";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Dialog, DialogEvents } from "effect/ui/kit";
import { describe, it } from "vitest";

import { confirmDialog } from "../../src/kit/headless.ts";

// A Page that opens the dialog from a message, as a row's menu would.
const Members = Html.component({
	name: "Members",
	model: Schema.Struct({ asking: Schema.Boolean, last: Schema.String }),
	message: Schema.Literals(["Ask", "Close", "Confirm"]),
}).make({
	init: () => ({ asking: false, last: "" }),
	update: ($, message) => ({ asking: message === "Ask", last: message }),
	view: (h, model) =>
		h.div.children(
			h.output.children(model.last),
			h.button.on("click", "Ask").children("Remove Ada"),
			confirmDialog(h, {
				open: model.asking,
				title: "Remove Ada?",
				description: "She loses access to the workspace.",
				confirm: "Remove",
				destructive: true,
				onOpenChange: (open) => (open ? "Ask" : "Close"),
				onConfirm: "Confirm",
			}),
		),
});

const dialog = HtmlLocator.role("alertdialog", { name: "Remove Ada?" });
const out = HtmlLocator.role("status");
const scene = (f: (s: HtmlScene.Steps<typeof Members>) => unknown) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(Members, {}));
	}).pipe(Effect.scoped, Effect.runSync);

describe("Ui.confirmDialog", () => {
	it("opens from the Model and sends the confirming message", () =>
		scene((s) =>
			s
				.expect(dialog)
				.toBeAbsent()
				.click(HtmlLocator.role("button", { name: "Remove Ada" }))
				.expect(dialog)
				.toExist()
				.click(HtmlLocator.role("button", { name: /^Remove$/ }))
				.expect(out)
				.toHaveText("Confirm")
				.expect(dialog)
				.toBeAbsent(),
		));

	it("closes when the dialog asks to, from Cancel or Escape", () =>
		scene((s) =>
			s
				.click(HtmlLocator.role("button", { name: "Remove Ada" }))
				.expect(HtmlLocator.role("button", { name: "Cancel" }))
				.toExist()
				.childEmit(Dialog, DialogEvents.RequestedClose({ reason: "close-press" }))
				.expect(out)
				.toHaveText("Close")
				.expect(dialog)
				.toBeAbsent(),
		));
});
