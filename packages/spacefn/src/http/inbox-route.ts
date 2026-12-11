/**
 * `POST /_space/inbox?to=<address>&from=<address>`: hands the body, a raw MIME
 * message, to the App's Inbox handlers. It answers with what the handler did:
 * `{ rejected }` with the reason, and `{ forwarded }` with the addresses, for
 * the relay that posted it to act on.
 *
 * In `space dev` it takes any request, for Observe's test form and for curl.
 * Deployed, it takes only one signed as Standard Webhooks (or Svix) sign them
 * with `INBOX_SECRET`, and is absent without that secret: on Cloudflare, mail
 * comes in through the Worker's `email` handler instead.
 */
import { Config, Effect, Option, type Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { type InboxHandler, receiveMail } from "../services/mail/inbox.ts";
import { verifyWebhook } from "./webhook-signature.ts";

/** The secret a deployed App's Inbox route checks signatures with. */
export const INBOX_SECRET = "INBOX_SECRET";

export const INBOX_PATH = "/_space/inbox";

export const inboxRoute = (handlers: readonly InboxHandler[], { dev }: { readonly dev: boolean }) =>
	Effect.gen(function* () {
		if (handlers.length === 0) return;
		let secret: Redacted.Redacted<string> | undefined;
		if (!dev) {
			const configured = yield* Config.Redacted(INBOX_SECRET).pipe(
				Config.option,
				Effect.orElseSucceed(() => Option.none<Redacted.Redacted<string>>()),
			);
			if (Option.isNone(configured)) return;
			secret = configured.value;
		}
		const router = yield* HttpRouter.HttpRouter;
		yield* router.add(
			"POST",
			INBOX_PATH,
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				const url = new URL(request.url, "http://app");
				const to = url.searchParams.get("to");
				if (!to) return HttpServerResponse.text("Give the address with ?to=", { status: 400 });
				const raw = new Uint8Array(yield* request.arrayBuffer);
				if (secret && !(yield* verifyWebhook(secret, request.headers, raw)))
					return HttpServerResponse.text("Bad signature", { status: 401 });
				let rejected: string | undefined;
				const forwarded: string[] = [];
				yield* receiveMail(handlers, {
					from: url.searchParams.get("from") ?? "sender@localhost",
					to,
					raw,
					forward: (address) => Effect.sync(() => void forwarded.push(address)),
					reject: (reason) => Effect.sync(() => void (rejected = reason)),
				});
				return yield* HttpServerResponse.json({ rejected: rejected ?? null, forwarded });
			}).pipe(
				Effect.catch(() =>
					Effect.succeed(HttpServerResponse.text("The mail couldn't be read", { status: 400 })),
				),
			),
		);
	});
