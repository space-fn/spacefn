import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { Bucket } from "../src/services/bucket.ts";
import {
	Mail,
	Mailable,
	MailError,
	MailOutbox,
	renderMail,
	MailDriver,
} from "../src/services/mail/index.ts";
import { MiB } from "../src/services/mail/message.ts";

const Invoices = Bucket.make("invoices");

class InvoiceMail extends Mailable.Class<InvoiceMail>("InvoiceMail")(
	{ key: Schema.String },
	{
		replyTo: () => "billing@example.com",
		subject: () => "Your invoice",
		view: (h) => h.p("Attached."),
		attachments: (mail) => [
			Mail.attach({ filename: "terms.txt", content: "Pay in 30 days." }),
			Mail.attachFrom(Invoices, mail.key),
		],
	},
) {}

class Sized extends Mailable.Class<Sized>("Sized")(
	{ sizes: Schema.Array(Schema.Number) },
	{
		subject: () => "Files",
		view: (h) => h.p("Files"),
		attachments: (mail) =>
			mail.sizes.map((size, i) =>
				Mail.attach({ filename: `file-${i}.bin`, content: new Uint8Array(size) }),
			),
	},
) {}

class BadName extends Mailable.Class<BadName>("BadName")(
	{},
	{
		subject: () => "Bad",
		view: (h) => h.p("Bad"),
		attachments: () => [Mail.attach({ filename: "a\r\nb.txt", content: "x" })],
	},
) {}

const invoices = Invoices.layer.pipe(Layer.provide(Bucket.memory));
const withInvoice = Effect.gen(function* () {
	yield* Invoices.put("2026/inv-7.pdf", new TextEncoder().encode("%PDF"), {
		contentType: "application/pdf",
	});
});

/** A driver that records what it was given and takes at most `limit` bytes. */
const limited = (limit: number) => {
	const sent: unknown[] = [];
	return {
		sent,
		layer: Layer.succeed(Mail, {
			maxAttachmentBytes: limit,
			send: (message) => Effect.sync(() => void sent.push(message)),
		}),
	};
};

describe("Mail attachments", () => {
	it.effect("renders cc, bcc, replyTo and the attachments, read from a Bucket", () =>
		Effect.gen(function* () {
			yield* withInvoice;
			const message = yield* renderMail(new InvoiceMail({ key: "2026/inv-7.pdf" }), {
				to: "ada@example.com",
				cc: "Accounts <accounts@example.com>",
				bcc: ["audit@example.com"],
			});
			expect(message).toMatchObject({
				cc: ["Accounts <accounts@example.com>"],
				bcc: ["audit@example.com"],
				replyTo: ["billing@example.com"],
			});
			expect(
				message.attachments!.map((a) => [
					a.filename,
					a.contentType,
					new TextDecoder().decode(a.content),
				]),
			).toEqual([
				["terms.txt", "text/plain; charset=utf-8", "Pay in 30 days."],
				["inv-7.pdf", "application/pdf", "%PDF"],
			]);
		}).pipe(Effect.provide(invoices)),
	);

	it.effect("fails when the Bucket has no such object", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				renderMail(new InvoiceMail({ key: "missing.pdf" }), {
					to: "ada@example.com",
					cc: "Accounts <accounts@example.com>",
					bcc: ["audit@example.com"],
				}),
			);
			expect(error).toBeInstanceOf(MailError);
			expect(error.message).toContain("missing.pdf is not in the bucket");
		}).pipe(Effect.provide(invoices)),
	);

	it.effect("refuses a cc that isn't an address and a control character in a filename", () =>
		Effect.gen(function* () {
			const refused = (mail: object, cc?: string) =>
				Effect.flip(renderMail(mail, { to: "ada@example.com", cc })).pipe(
					Effect.map((error) => error.message),
				);
			expect(yield* refused(new BadName({}), "eve@evil.test\r\nBcc: x@y.z")).toContain(
				"is not an email address",
			);
			expect(yield* refused(new BadName({}))).toContain("control character");
		}),
	);

	it.effect("names the file that takes a mail over its driver's limit", () =>
		Effect.gen(function* () {
			const driver = limited(MiB);
			const error = yield* Effect.flip(
				Mail.send(new Sized({ sizes: [600 * 1024, 600 * 1024] }), { to: "ada@example.com" }).pipe(
					Effect.provide(driver.layer),
				),
			);
			expect(error.message).toBe(
				"Sized: file-1.bin takes the attachments to 1.2 MiB, over the Mail driver's limit of 1.0 MiB",
			);
			expect(driver.sent).toHaveLength(0);
			yield* Mail.send(new Sized({ sizes: [MiB] }), { to: "ada@example.com" }).pipe(
				Effect.provide(driver.layer),
			);
			expect(driver.sent).toHaveLength(1);
		}),
	);

	it.effect("asks for the Bucket the attachments are read from", () =>
		Effect.gen(function* () {
			yield* withInvoice;
			const send = Mail.send(new InvoiceMail({ key: "2026/inv-7.pdf" }), {
				to: "ada@example.com",
				cc: "Accounts <accounts@example.com>",
				bcc: ["audit@example.com"],
			});
			// @ts-expect-error: the Bucket's Resource is needed too.
			const _withoutBucket: Effect.Effect<void, MailError, Mail> = send;
			yield* send;
			const sent = yield* (yield* MailOutbox).sent;
			expect(sent[0]!.attachments).toHaveLength(2);
		}).pipe(Effect.provide([invoices, MailDriver.memory])),
	);

	it.effect("keeps the attachments' names on the span in space dev", () =>
		Effect.gen(function* () {
			const span = yield* Effect.currentSpan;
			yield* (yield* Mail).send({
				to: ["ada@example.com"],
				cc: ["grace@example.com"],
				subject: "Hi",
				html: "<p>Hi</p>",
				attachments: [
					Mail.attach({
						filename: "a.pdf",
						content: new Uint8Array(3),
						contentType: "application/pdf",
					}),
				],
			});
			const attributes = Object.fromEntries(span.attributes);
			expect(attributes["mail.cc"]).toBe("grace@example.com");
			expect(JSON.parse(attributes["mail.attachments"] as string)).toEqual([
				{ filename: "a.pdf", contentType: "application/pdf", size: 3 },
			]);
		}).pipe(Effect.withSpan("Mail Test"), Effect.provide(MailDriver.platform({ dev: true }))),
	);

	it.effect("sends cc, bcc, reply_to and base64 attachments to Resend", () =>
		Effect.gen(function* () {
			const bodies: unknown[] = [];
			const client = Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request) =>
					Effect.sync(() => {
						if (request.body._tag === "Uint8Array")
							bodies.push(JSON.parse(new TextDecoder().decode(request.body.body)));
						return HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }));
					}),
				),
			);
			yield* withInvoice;
			yield* Mail.send(new InvoiceMail({ key: "2026/inv-7.pdf" }), {
				to: "ada@example.com",
				cc: "Accounts <accounts@example.com>",
				bcc: ["audit@example.com"],
			}).pipe(
				Effect.provide(
					MailDriver.resend({ apiKey: Redacted.make("re_test"), from: "hello@example.com" }).pipe(
						Layer.provide(client),
					),
				),
			);
			expect(bodies[0]).toMatchObject({
				cc: ["Accounts <accounts@example.com>"],
				bcc: ["audit@example.com"],
				reply_to: ["billing@example.com"],
				attachments: [
					{
						filename: "terms.txt",
						content: btoa("Pay in 30 days."),
						content_type: "text/plain; charset=utf-8",
					},
					{ filename: "inv-7.pdf", content: btoa("%PDF"), content_type: "application/pdf" },
				],
			});
		}).pipe(Effect.provide(invoices)),
	);
});
