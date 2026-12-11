import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { bucketLayer } from "../src/bun/blob.ts";
import { INBOX_PATH, inboxRoute } from "../src/http/inbox-route.ts";
import { signWebhook, verifyWebhook } from "../src/http/webhook-signature.ts";
import { Bucket } from "../src/services/bucket.ts";
import {
	authResults,
	handlerFor,
	parseMail,
	receiveMail,
	type Envelope,
	type ReceivedMail,
} from "../src/services/mail/inbox.ts";
import { Mailable, MailOutbox, MailDriver, Inbox } from "../src/services/mail/index.ts";
import { dir } from "./bun/helpers.ts";

const Support = Inbox.make("support", {
	domain: "in.example.com",
	addresses: ["help@in.example.com", "billing@in.example.com"],
});

class Thanks extends Mailable.Class<Thanks>("Thanks")(
	{ to: Schema.String },
	{ from: () => "help@in.example.com", subject: () => "Re: Hello", view: (h) => h.p("Thanks") },
) {}

const RAW = [
	"Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=ada@example.org; dkim=pass header.d=example.org; dmarc=fail",
	"From: Ada <Ada@Example.org>",
	"To: help@in.example.com",
	"Subject: Hello",
	"Message-ID: <two@example.org>",
	"In-Reply-To: <one@example.org>",
	"References: <zero@example.org> <one@example.org>",
	"MIME-Version: 1.0",
	'Content-Type: multipart/mixed; boundary="b"',
	"",
	"--b",
	"Content-Type: text/plain; charset=utf-8",
	"",
	"Hi there",
	"--b",
	'Content-Type: text/plain; name="note.txt"',
	'Content-Disposition: attachment; filename="note.txt"',
	"",
	"a note",
	"--b--",
	"",
].join("\r\n");

const bytes = new TextEncoder().encode(RAW);

const envelope = (to: string, done: string[] = []): Envelope => ({
	from: "bounce@example.org",
	to,
	raw: bytes,
	forward: (address) => Effect.sync(() => void done.push(`forward ${address}`)),
	reject: (reason) => Effect.sync(() => void done.push(`reject ${reason}`)),
});

const layer = Layer.merge(bucketLayer(join(dir, "inbox")), MailDriver.memory);

describe("Inbox", () => {
	it("is a Resource with a bucket of its own", () => {
		expect(Support["~spacefn/infra"]).toMatchObject({
			kind: "inbox",
			name: "support",
			key: "inbox:support",
			domain: "in.example.com",
			apex: false,
			bucket: "inbox-support",
			bucketBinding: "BUCKET_INBOX_SUPPORT",
		});
		const bad = (options: Parameters<typeof Inbox.make>[1]) => () => Inbox.make("x", options);
		expect(bad({ domain: "In.example.com", addresses: [] })).toThrow(/lowercase domain/);
		expect(bad({ domain: "in.example.com", addresses: [] })).toThrow(/at least one/);
		expect(bad({ domain: "in.example.com", addresses: ["a@example.com" as never] })).toThrow(
			/not a lowercase address on in.example.com/,
		);
		expect(() => Inbox.make("Support", { domain: "in.example.com", addresses: [] })).toThrow(
			/lowercase letters/,
		);
	});

	it("finds the handler by address, without a +tag", () => {
		const handler = Support.handle(() => Effect.void);
		expect(handlerFor([handler], "Help+order-7@in.example.com")).toBe(handler);
		expect(handlerFor([handler], "sales@in.example.com")).toBeUndefined();
	});

	it("reads the receiving server's verdicts", () => {
		expect(
			authResults([
				{ name: "Authentication-Results", value: "mx; spf=softfail; dkim=none; dmarc=pass" },
				{ name: "Authentication-Results", value: "forged; spf=pass" },
			]),
		).toEqual({ spf: "softfail", dkim: "none", dmarc: "pass" });
		expect(authResults([])).toEqual({ spf: "none", dkim: "none", dmarc: "none" });
	});

	it.effect("parses a mail", () =>
		Effect.gen(function* () {
			const mail = yield* parseMail(envelope("help@in.example.com"));
			expect(mail).toMatchObject({
				from: "ada@example.org",
				to: ["help@in.example.com"],
				recipient: "help@in.example.com",
				subject: "Hello",
				messageId: "<two@example.org>",
				inReplyTo: "<one@example.org>",
				references: ["<zero@example.org>", "<one@example.org>"],
				auth: { spf: "pass", dkim: "pass", dmarc: "fail" },
			});
			expect(mail.text?.trim()).toBe("Hi there");
			expect(mail.attachments).toHaveLength(1);
			expect(mail.attachments[0]!.filename).toBe("note.txt");
			expect(new TextDecoder().decode(mail.attachments[0]!.content as Uint8Array)).toBe("a note");
			expect(mail.headers.find((h) => h.name === "Subject")?.value).toBe("Hello");
		}),
	);

	it.effect("keeps the bytes, runs the handler and replies in the thread", () =>
		Effect.gen(function* () {
			let got: ReceivedMail | undefined;
			const handler = Support.handle((mail) =>
				Effect.gen(function* () {
					got = mail;
					yield* mail.reply(new Thanks({ to: mail.from }));
				}),
			);
			yield* receiveMail([handler], envelope("help@in.example.com"));
			expect(got?.subject).toBe("Hello");
			expect(got?.key).toMatch(/^\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.eml$/);
			const kept = yield* (yield* Bucket).open("inbox-support").get(got!.key);
			expect(kept._tag).toBe("Some");
			expect(yield* got!.raw).toBe(bytes);
			const [sent] = yield* (yield* MailOutbox).sent;
			expect(sent).toMatchObject({
				to: ["ada@example.org"],
				inReplyTo: "<two@example.org>",
				references: ["<zero@example.org>", "<one@example.org>", "<two@example.org>"],
			});
		}).pipe(Effect.provide(layer)),
	);

	it.effect("never fails: a handler's failure is logged, not bounced", () =>
		Effect.gen(function* () {
			const done: string[] = [];
			const handler = Support.handle(() => Effect.fail("boom"));
			yield* receiveMail([handler], envelope("billing@in.example.com", done));
			expect(done).toEqual([]);
		}).pipe(Effect.provide(layer)),
	);

	it.effect("rejects mail to an address no Inbox has, and forwards on request", () =>
		Effect.gen(function* () {
			const done: string[] = [];
			const handler = Support.handle((mail) => mail.forward("ops@example.com"));
			yield* receiveMail([handler], envelope("sales@in.example.com", done));
			yield* receiveMail([handler], envelope("help@in.example.com", done));
			expect(done).toEqual(["reject No such address", "forward ops@example.com"]);
		}).pipe(Effect.provide(layer)),
	);

	it("takes test mail over HTTP in dev, and says what the handler did", async () => {
		const handler = Support.handle((mail) =>
			mail.subject === "Hello" ? mail.forward("ops@example.com") : Effect.void,
		);
		const app = HttpRouter.toWebHandler(
			Layer.effectDiscard(inboxRoute([handler], { dev: true })).pipe(
				HttpRouter.provideRequest(layer),
				Layer.provide(HttpServer.layerServices),
			),
			{ disableLogger: true },
		);
		const post = (query: string) =>
			app.handler(
				new Request(`http://app.test${INBOX_PATH}${query}`, { method: "POST", body: RAW }),
			);
		try {
			const forwarded = await post("?to=help%40in.example.com&from=ada%40example.org");
			expect(await forwarded.json()).toEqual({ rejected: null, forwarded: ["ops@example.com"] });
			const rejected = await post("?to=sales%40in.example.com");
			expect(await rejected.json()).toEqual({ rejected: "No such address", forwarded: [] });
			expect((await post("")).status).toBe(400);
		} finally {
			await app.dispose();
		}
	});

	const SECRET = `whsec_${Buffer.from("inbox-test-secret").toString("base64")}`;

	it.effect("verifies Standard Webhooks and Svix signatures, within five minutes", () =>
		Effect.gen(function* () {
			const secret = Redacted.make(SECRET);
			const body = new TextEncoder().encode("hello");
			const now = 1_800_000_000_000;
			const headers = yield* signWebhook(secret, "msg_1", body, now);
			expect(yield* verifyWebhook(secret, headers, body, now)).toBe(true);
			const svix = Object.fromEntries(
				Object.entries(headers).map(([name, value]) => [name.replace("webhook-", "svix-"), value]),
			);
			expect(yield* verifyWebhook(secret, svix, body, now)).toBe(true);
			expect(yield* verifyWebhook(secret, headers, new TextEncoder().encode("hellO"), now)).toBe(
				false,
			);
			expect(yield* verifyWebhook(secret, headers, body, now + 6 * 60_000)).toBe(false);
			expect(yield* verifyWebhook(Redacted.make("whsec_b3RoZXI="), headers, body, now)).toBe(false);
			expect(yield* verifyWebhook(secret, {}, body, now)).toBe(false);
		}),
	);

	it("takes only signed mail once deployed, and is absent without INBOX_SECRET", async () => {
		const handler = Support.handle((mail) => mail.forward("ops@example.com"));
		const deployed = (env: Record<string, string>) =>
			HttpRouter.toWebHandler(
				Layer.effectDiscard(inboxRoute([handler], { dev: false })).pipe(
					HttpRouter.provideRequest(layer),
					Layer.provide(HttpServer.layerServices),
					Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
				),
				{ disableLogger: true },
			);
		const url = `http://app.test${INBOX_PATH}?to=help%40in.example.com`;
		const body = new TextEncoder().encode(RAW);
		const app = deployed({ INBOX_SECRET: SECRET });
		const absent = deployed({});
		try {
			expect((await app.handler(new Request(url, { method: "POST", body }))).status).toBe(401);
			const headers = await Effect.runPromise(signWebhook(Redacted.make(SECRET), "msg_2", body));
			const signed = await app.handler(new Request(url, { method: "POST", body, headers }));
			expect(await signed.json()).toEqual({ rejected: null, forwarded: ["ops@example.com"] });
			expect((await absent.handler(new Request(url, { method: "POST", body }))).status).toBe(404);
		} finally {
			await app.dispose();
			await absent.dispose();
		}
	});
});
