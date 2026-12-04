// The releases' queries, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Query } from "effect/ui";

export const Release = Schema.Struct({
	version: Schema.String,
	/** `YYYY-MM-DD`. */
	date: Schema.String,
	notes: Schema.Array(Schema.String),
});
export type Release = typeof Release.Type;

/** The releases, newest first. They only change with a deploy. */
export class ListReleases extends Query.Service<ListReleases>()("releases/ListReleases", {
	success: Schema.Array(Release),
	staleTime: "Infinity",
}) {}
