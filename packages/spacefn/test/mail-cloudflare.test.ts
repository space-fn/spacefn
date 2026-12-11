import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { binding } from "../src/cloudflare/bindings.ts";
import { Mailer, SendEmailBindings } from "../src/services/mail/cloudflare.ts";
import { Mail, Mailable } from "../src/services/mail/index.ts";
import { mailerBinding } from "../src/services/mail/mailer.ts";

const Outgoing = Mailer.make("outgoing", { domain: "mail.example.com" });

class Invoice extends Mailable.Class<Invoice>("Invoice")(
	{ replyTo: Schema.Array(Schema.String) },
	{
		replyTo: (mail) => mail.replyTo,
		subject: () => "Your invoice",
		view: (h) => h.p("Attached."),
		text: () => "Attached.",
		attachments: () => [Mail.attach({ filename: "invoice.txt", content: "Total: 10" })],
	},
) {}

const sent: unknown[] = [];
const cloudflare = (env: Record<string, unknown>) =>
	Mailer.mail(Outgoing).pipe(
		Layer.provide([
			Outgoing.layer,
			Layer.succeed(SendEmailBindings, (name: string) => binding(env, name, "send_email")),
		]),
	);
const worker = cloudflare({
	MAILER_MAIL_EXAMPLE_COM: { send: async (message: unknown) => void sent.push(message) },
});

describe("Mailer.make", () => {
	it("declares a Mailer for a domain, with its binding", () => {
		expect(Outgoing.domain).toBe("mail.example.com");
		expect(mailerBinding("mail.example.com")).toBe("MAILER_MAIL_EXAMPLE_COM");
	});

	it("refuses anything that isn't a lowercase domain", () => {
		expect(() => Mailer.make("outgoing", { domain: "Mail.Example.com" })).toThrow(
			"lowercase domain name",
		);
		expect(() => Mailer.make("outgoing", { domain: "hello@example.com" })).toThrow(
			"lowercase domain name",
		);
		expect(() => Mailer.make("outgoing", { domain: "localhost" })).toThrow("lowercase domain name");
	});

	it("refuses a name that isn't lowercase letters, digits and dashes", () => {
		expect(() => Mailer.make("Outgoing", { domain: "mail.example.com" })).toThrow(
			"name it in lowercase",
		);
	});
});

describe("Mailer.mail", () => {
	it.effect("sends through the Mailer's send_email binding", () =>
		Effect.gen(function* () {
			sent.length = 0;
			yield* Mail.send(new Invoice({ replyTo: ["help@example.com"] }), {
				to: "Ada <ada@example.com>",
				cc: "books@example.com",
				bcc: "audit@example.com",
			});
			expect(sent).toEqual([
				{
					from: "no-reply@mail.example.com",
					to: ["Ada <ada@example.com>"],
					cc: ["books@example.com"],
					bcc: ["audit@example.com"],
					replyTo: "help@example.com",
					subject: "Your invoice",
					html: expect.stringContaining("<p>Attached.</p>"),
					text: "Attached.",
					attachments: [
						{
							disposition: "attachment",
							filename: "invoice.txt",
							type: "text/plain; charset=utf-8",
							content: new TextEncoder().encode("Total: 10"),
						},
					],
				},
			]);
		}).pipe(Effect.provide(worker)),
	);

	it.effect("takes one Reply-To address", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Mail.send(new Invoice({ replyTo: ["a@example.com", "b@example.com"] }), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: "audit@example.com",
				}),
			);
			expect(error.message).toContain("Invoice has more than one Reply-To address");
		}).pipe(Effect.provide(worker)),
	);

	it.effect("fails with a MailError when Cloudflare refuses", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Mail.send(new Invoice({ replyTo: [] }), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: "audit@example.com",
				}),
			);
			expect(error._tag).toBe("MailError");
			expect(error.message).toBe("Cloudflare refused the mail");
		}).pipe(
			Effect.provide(
				cloudflare({
					MAILER_MAIL_EXAMPLE_COM: {
						send: async () => {
							throw new Error("destination address not verified");
						},
					},
				}),
			),
		),
	);

	it.effect("limits a mail's attachments to 18 MiB", () =>
		Effect.gen(function* () {
			expect((yield* Mail).maxAttachmentBytes).toBe(18 * 1024 * 1024);
		}).pipe(Effect.provide(worker)),
	);
});
