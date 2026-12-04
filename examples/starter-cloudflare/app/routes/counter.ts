// A Page: the server renders it and the browser hydrates it.
import { Schema } from "effect";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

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
			h.main.children(
				h.h1.children("Counter"),
				h.p.children(
					h.button.on("click", Message.ClickedDecrement()).children("−"),
					h.output.children(String(count)),
					h.button.on("click", Message.ClickedIncrement()).children("+"),
				),
				h.a.attr("href", "/").children("Todos"),
			),
	});
