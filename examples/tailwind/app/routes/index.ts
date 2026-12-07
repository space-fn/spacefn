// The team page at /. It only connects the team module to the web: the server renders it
// with its queries' data, and the browser runs the search over RPC as you type.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { badge, card } from "#lib/ui/components.ts";
import { SearchMembers, TeamTitle } from "#modules/team/api.ts";

const Message = UiSchema.TaggedEnum({ UpdatedQuery: { value: Schema.String } });

export default Page.model(Schema.Struct({ query: Schema.String }))
	.message(Message)
	.queries({
		title: { query: TeamTitle, args: () => ({}) },
		// Waits for a pause in typing; the last list stays up until the new one comes.
		members: {
			query: SearchMembers,
			args: ($) => ({ query: $.model.query }),
			debounce: "200 millis",
		},
	})
	.make({
		init: () => ({ query: "" }),
		update: {
			UpdatedQuery: ($, { value }) => $.set({ query: value }),
		},
		head: ({ queries }) => [Head.title(AsyncResult.getOrElse(queries.title, () => "Team"))],
		view: (h, { query }) =>
			h.main.class("mx-auto max-w-2xl space-y-6 p-6").children(
				h.h1
					.class("text-brand-700 dark:text-brand-50 text-3xl font-bold")
					.children(AsyncResult.getOrElse(h.queries.title, () => "Team")),
				h.input
					.attr("type", "search")
					.attr("placeholder", "Search by name or role")
					.class(
						"rounded-card focus:outline-brand-600 w-full border border-gray-300 px-3 py-2 focus:outline-2 dark:border-gray-700 dark:bg-gray-900",
					)
					.value(query)
					.on("input", ({ value }) => Message.UpdatedQuery({ value })),
				AsyncResult.match(h.queries.members, {
					onInitial: () => h.p.class("text-gray-500").children("Loading…"),
					onFailure: () => h.p.attr("role", "alert").children("Couldn't load the team."),
					onSuccess: ({ value }) =>
						h.ul
							.class("grid gap-3 sm:grid-cols-2")
							.children(
								...(value.length === 0
									? [h.li.class("text-gray-500").children("No one matches.")]
									: value.map((member) =>
											h.li.children(
												card(h, [
													h.h2.class("text-lg font-semibold").children(member.name),
													h.p
														.class("mt-1 flex gap-2")
														.children(
															badge(h, member.role),
															member.lead ? badge(h, "Lead", "brand") : null,
														),
												]),
											),
										)),
							),
				}),
			),
	});
