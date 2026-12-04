// A Page: the server renders it and the browser hydrates it.
import { Schema } from "effect";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

const Message = UiSchema.TaggedEnum({ ClickedIncrement: {}, ClickedDecrement: {} });

export default Page.model(Schema.Struct({ count: Schema.Number }))
	.message(Message)
	.make({
		init: () => ({ count: 0 }),
		update: {
			ClickedIncrement: ($) => $.evolve({ count: (count) => count + 1 }),
			ClickedDecrement: ($) => $.evolve({ count: (count) => count - 1 }),
		},
		head: () => [Head.title("Counter")],
		view: (h, { count }) =>
			h.main
				.attr("class", "ui-stack")
				.children(
					h.h1.children("Counter"),
					h.p
						.attr("class", "ui-row")
						.children(
							Ui.button(h, { variant: "outline", size: "icon" })
								.attr("aria-label", "Decrement")
								.on("click", Message.ClickedDecrement())
								.children("−"),
							h.output.children(String(count)),
							Ui.button(h, { variant: "outline", size: "icon" })
								.attr("aria-label", "Increment")
								.on("click", Message.ClickedIncrement())
								.children("+"),
						),
					Ui.buttonLink(h, { href: "/", variant: "link" }).children("Todos"),
				),
	});
