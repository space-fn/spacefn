// /admin/login: staff give ADMIN_TOKEN, and get the admin cookie for 8 hours.
import { Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { Endpoint, redirect } from "spacefn";
import { html } from "spacefn/html";

import { COOKIE, isAdminToken } from "#lib/admin/gate.ts";
import { layout } from "#lib/admin/layout.ts";

const form = (refused: boolean) =>
	layout(
		"Sign in",
		html`<form method="post" class="stack">
			${refused ? html`<p role="alert">That isn't the admin token.</p>` : ""}
			<label>Admin token <input name="token" type="password" autocomplete="off" required /></label>
			<button type="submit">Sign in</button>
		</form>`,
	);

export default [
	Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed(form(false))),
	Endpoint.post({ access: "anyone", body: Schema.Struct({ token: Schema.String }) }).handle(
		({ body }) =>
			Effect.map(isAdminToken(body.token), (ok) =>
				ok
					? HttpServerResponse.setCookieUnsafe(redirect("/admin"), COOKIE, body.token, {
							httpOnly: true,
							sameSite: "strict",
							path: "/admin",
							maxAge: "8 hours",
						})
					: HttpServerResponse.text(String(form(true)), {
							status: 401,
							contentType: "text/html; charset=utf-8",
						}),
			),
	),
];
