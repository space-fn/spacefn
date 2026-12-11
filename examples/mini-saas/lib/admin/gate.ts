// The admin pages' gate. Staff give ADMIN_TOKEN once on /login; it's kept in an httpOnly
// cookie, and every other admin request must carry it.
import { Effect, Option, Redacted } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { redirect } from "spacefn";

import { AdminToken } from "#config/env.ts";

export const COOKIE = "admin";

const digest = (text: string) =>
	Effect.promise(
		async () =>
			new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
	);

/** Whether `given` is ADMIN_TOKEN, compared in constant time. */
export const isAdminToken = (given: string) =>
	Effect.gen(function* () {
		const [a, b] = [yield* digest(given), yield* digest(Redacted.value(yield* AdminToken))];
		let diff = 0;
		for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
		return diff === 0;
	});

/** Runs `next` for a request with the admin cookie, and sends the rest to /login. */
export const requireAdmin = <E, R>(
	next: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		if (new URL(request.url, "http://admin").pathname === "/admin/login") return yield* next;
		const cookie = Option.fromNullishOr(request.cookies[COOKIE]);
		if (Option.isSome(cookie) && (yield* isAdminToken(cookie.value))) return yield* next;
		return redirect("/admin/login");
	});
