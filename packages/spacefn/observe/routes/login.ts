// Signing in with Observe's token, when it is opened with `token` rather than `access`.
import { Effect, Schema } from "effect";
import { Endpoint } from "spacefn";
import { signIn, signInPage } from "spacefn/internal/observe";

export default [
	Endpoint.get({
		query: Schema.Struct({
			to: Schema.optional(Schema.String),
			wrong: Schema.optional(Schema.String),
		}),
		access: "anyone",
	}).handle(({ query }) =>
		Effect.succeed(signInPage({ to: query.to, wrong: query.wrong !== undefined })),
	),
	Endpoint.post({
		body: Schema.Struct({ token: Schema.String, to: Schema.optional(Schema.String) }),
		access: "anyone",
	}).handle(({ body }) => signIn(body)),
];
