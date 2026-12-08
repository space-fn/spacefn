// /api/v1/w/:workspace/issues: the workspace's issues as JSON, for a script with an API
// token from the account page, sent as Authorization: Bearer. GET needs issues:read and
// POST issues:write; a signed-in browser may do both. Only the token's user's workspaces.
import { Schema } from "effect";
import { ApiToken, Endpoint } from "spacefn";

import { Day, PriorityLevel, StatusName } from "#modules/issues/api.ts";
import { create, search } from "#modules/issues/issues.ts";

const params = { workspace: Schema.String };

export default [
	Endpoint.get({
		params,
		query: Schema.Struct({
			project: Schema.optional(Schema.String),
			status: Schema.optional(StatusName),
			q: Schema.optional(Schema.String),
			page: Schema.optional(Schema.FiniteFromString),
		}),
		access: ApiToken.can("issues:read"),
	}).handle(({ user, params, query }) =>
		search(user, { ...query, workspace: params.workspace, page: query.page ?? 1 }),
	),
	Endpoint.post({
		params,
		body: Schema.Struct({
			project: Schema.String,
			title: Schema.NonEmptyString,
			body: Schema.optional(Schema.String),
			priority: Schema.optional(PriorityLevel),
			dueOn: Schema.optional(Schema.NullOr(Day)),
		}),
		access: ApiToken.can("issues:write"),
	}).handle(({ user, params, body }) =>
		create(user, {
			workspace: params.workspace,
			project: body.project,
			title: body.title,
			body: body.body ?? "",
			priority: body.priority ?? 0,
			dueOn: body.dueOn ?? null,
		}),
	),
];
