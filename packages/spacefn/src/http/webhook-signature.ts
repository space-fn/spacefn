/**
 * Standard Webhooks signatures (standardwebhooks.com), which Svix, and so
 * Resend, also send under `svix-` headers: `v1,<base64 HMAC-SHA256>` of
 * `<id>.<timestamp>.<body>` under the `whsec_` secret.
 */
import { Effect, Redacted, Result } from "effect";
import { Mac } from "effect/crypto";
import { Base64 } from "effect/encoding";

import { hmacSign, hmacVerify } from "../auth/crypto.ts";

/** How far a signature's timestamp may be from now: 5 minutes, as the spec has it. */
const TOLERANCE_SECONDS = 5 * 60;

const header = (headers: Readonly<Record<string, string | undefined>>, name: string) =>
	headers[`webhook-${name}`] ?? headers[`svix-${name}`];

const secretBytes = (secret: Redacted.Redacted<string>) =>
	Result.getOrUndefined(Base64.decode(Redacted.value(secret).replace(/^whsec_/, "")));

const signed = (id: string, timestamp: string, body: Uint8Array) => {
	const prefix = new TextEncoder().encode(`${id}.${timestamp}.`);
	const bytes = new Uint8Array(prefix.length + body.length);
	bytes.set(prefix);
	bytes.set(body, prefix.length);
	return bytes;
};

/**
 * Whether `body` carries a good signature under `secret`, made within five
 * minutes of `now`. Headers are lower-cased, as the HTTP server gives them.
 */
export const verifyWebhook = (
	secret: Redacted.Redacted<string>,
	headers: Readonly<Record<string, string | undefined>>,
	body: Uint8Array,
	now = Date.now(),
): Effect.Effect<boolean> =>
	Effect.gen(function* () {
		const id = header(headers, "id");
		const timestamp = header(headers, "timestamp");
		const signatures = header(headers, "signature");
		const key = secretBytes(secret);
		if (!id || !timestamp || !signatures || !key) return false;
		if (!/^\d+$/.test(timestamp)) return false;
		if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
		const data = signed(id, timestamp, body);
		for (const entry of signatures.split(" ")) {
			const [version, value] = entry.split(",");
			if (version !== "v1" || !value) continue;
			const tag = Result.getOrUndefined(Base64.decode(value));
			if (tag && (yield* hmacVerify(Mac.hmacSha256, key, tag, data))) return true;
		}
		return false;
	});

/** @internal The headers that sign `body`, as a sender makes them: for tests and relays. */
export const signWebhook = (
	secret: Redacted.Redacted<string>,
	id: string,
	body: Uint8Array,
	now = Date.now(),
): Effect.Effect<Record<string, string>> =>
	Effect.gen(function* () {
		const timestamp = String(Math.floor(now / 1000));
		const tag = yield* hmacSign(Mac.hmacSha256, secretBytes(secret)!, signed(id, timestamp, body));
		return {
			"webhook-id": id,
			"webhook-timestamp": timestamp,
			"webhook-signature": `v1,${Base64.encode(tag)}`,
		};
	});
