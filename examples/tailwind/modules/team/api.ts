// The team's queries, as the page sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
import { Schema } from "effect";
import { Query } from "effect/ui";

export const Member = Schema.Struct({
	name: Schema.String,
	role: Schema.String,
	lead: Schema.Boolean,
});
export type Member = typeof Member.Type;

/** The team's name. It only changes with a deploy. */
export class TeamTitle extends Query.Service<TeamTitle>()("team/TeamTitle", {
	success: Schema.String,
	staleTime: "Infinity",
}) {}

/** The members whose name or role contains `query`. */
export class SearchMembers extends Query.Service<SearchMembers>()("team/SearchMembers", {
	args: { query: Schema.String },
	success: Schema.Array(Member),
	// The team is in code: a search's answer only changes with a deploy.
	staleTime: "Infinity",
}) {}
