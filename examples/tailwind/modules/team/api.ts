// The team's queries, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Query } from "spacefn/ui";

export const Member = Schema.Struct({
	name: Schema.String,
	role: Schema.String,
	lead: Schema.Boolean,
});
export type Member = typeof Member.Type;

/** The team's name. It only changes with a deploy. */
export const TeamTitle = Query.make("TeamTitle", {
	success: Schema.String,
	access: "anyone",
	staleTime: "Infinity",
});

/** The members whose name or role contains `query`. */
export const SearchMembers = Query.make("SearchMembers", {
	payload: { query: Schema.String },
	success: Schema.Array(Member),
	// The team is in code: a search's answer only changes with a deploy.
	access: "anyone",
	staleTime: "Infinity",
});
