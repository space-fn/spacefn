// The link in the verification mail, /verify-email/:token: marks the email verified and goes home.
import { Effect, Schema } from "effect";
import { BadRequest, Endpoint, redirect } from "spacefn";

import { verifyEmail } from "#modules/users/users.ts";

export default Endpoint.get({ access: "anyone", params: { token: Schema.String } }).handle(
	({ params }) =>
		Effect.flatMap(verifyEmail(params.token), (verified) =>
			verified
				? Effect.succeed(redirect("/"))
				: Effect.fail(new BadRequest({ message: "This link expired or is wrong" })),
		),
);
