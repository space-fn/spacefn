/**
 * `POST /_space/inbox?to=<address>&from=<address>` in `space dev`: hands the
 * body, a raw MIME message, to the App's Inbox handlers as if it had arrived,
 * for Observe's test form and for curl. It answers with what the handler did:
 * `{ rejected }` with the reason, and `{ forwarded }` with the addresses.
 * Absent once deployed, where mail comes in through the Platform.
 */
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { type InboxHandler, receiveMail } from "../services/mail/inbox.ts";

export const INBOX_PATH = "/_space/inbox";

export const inboxRoute = (handlers: readonly InboxHandler[]) =>
	Effect.gen(function* () {
		if (handlers.length === 0) return;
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
