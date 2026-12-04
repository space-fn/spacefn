// The release notes at /. The server renders it with its query's data; its styles are
// app/assets/site.css, which every Effect UI page loads.
import { AsyncResult } from "effect/reactivity";
import { Head } from "effect/ui";
import { Page } from "spacefn/ui";

import { ListReleases } from "#modules/releases/api.ts";

export default Page.queries({ releases: { query: ListReleases, args: () => ({}) } }).make({
	init: () => ({}),
	update: ($) => $.model,
	head: () => [Head.title("Release notes")],
	view: (h) =>
		h.main.children(
			h.h1.children("Release notes"),
			AsyncResult.match(h.queries.releases, {
				onInitial: () => h.p.children("Loading…"),
				onFailure: () => h.p.attr("role", "alert").children("Couldn't load the releases."),
				onSuccess: ({ value }) =>
					h.ol
						.class("releases")
						.children(
							...value.map((release) =>
								h.li.children(
									h.h2.children(release.version),
									h.time.attr("datetime", release.date).children(release.date),
									h.ul.children(...release.notes.map((note) => h.li.children(note))),
								),
							),
						),
			}),
		),
});
