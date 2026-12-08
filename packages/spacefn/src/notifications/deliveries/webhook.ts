import { Config, Effect, Redacted } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { Secret, WebhookRequest } from "../notification.ts";

const reveal = (value: string | Redacted.Redacted<string>) =>
	Redacted.isRedacted(value) ? Redacted.value(value) : value;

/** A plain value, or the one a Config reads, such as `Config.Redacted("SLACK_WEBHOOK_URL")`. */
const resolve = (value: Secret) =>
	Config.isConfig(value) ? Effect.map(value, reveal) : Effect.succeed(reveal(value));

/**
 * POSTs the request's JSON body. Any status but 2xx fails, so the Job retries
 * it; each try sends the same `Idempotency-Key`, `<notification id>/webhook`.
 */
export const post = (
	id: string,
	request: WebhookRequest,
): Effect.Effect<void, unknown, HttpClient.HttpClient> =>
	Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;
		const url = yield* resolve(request.url);
		const headers: Record<string, string> = { "idempotency-key": `${id}/webhook` };
		for (const [name, value] of Object.entries(request.headers ?? {}))
			headers[name] = yield* resolve(value);
		const sent = yield* HttpClientRequest.post(url).pipe(
			HttpClientRequest.setHeaders(headers),
			HttpClientRequest.bodyJson(request.body),
		);
		yield* client.execute(sent).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
	});
