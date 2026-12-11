import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Fiber, Layer, Logger, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
	Mail,
	Mailable,
	MailError,
	MailOutbox,
	renderMail,
	platformMail,
} from "../src/services/mail/index.ts";

/** The log lines of the Effects it is provided to. */
const logged: string[] = [];
const collect = Logger.layer([
	Logger.make(({ message }) => void logged.push((message as unknown[]).join(" "))),
]);

class WelcomeMail extends Mailable.Class<WelcomeMail>("WelcomeMail")(
	{ name: Schema.String },
	{
		subject: (mail) => `Welcome, ${mail.name}`,
		view: (h, mail) => h.div([h.h1(`Hi ${mail.name}`), h.p("Your <shop> is ready.")]),
		text: (mail) => `Hi ${mail.name}`,
	},
) {}

class Digest extends Mailable.Class<Digest>("Digest")(
	{},
	{
		from: () => "digest@example.com",
		subject: () => "Digest",
		view: (h) => h.p("Done"),
	},
) {}

class Nobody extends Mailable.Class<Nobody>("Nobody")(
	{},
	{ subject: () => "?", view: (h) => h.p("?") },
) {}

describe("Mail", () => {
	it.effect("renders a Mailable's view into an HTML document", () =>
		Effect.gen(function* () {
			const message = yield* renderMail(new WelcomeMail({ name: "Ada" }), {
				to: "ada@example.com",
			});
			expect(message).toMatchObject({
				to: ["ada@example.com"],
				subject: "Welcome, Ada",
				text: "Hi Ada",
				mailable: "WelcomeMail",
			});
			expect(message.html).toMatch(/^<!doctype html>/);
			expect(message.html).toContain("<title>Welcome, Ada</title>");
			expect(message.html).toContain("<h1>Hi Ada</h1>");
			expect(message.html).toContain("Your &lt;shop&gt; is ready.");
		}),
	);

	it.effect("takes recipients and sender from the options", () =>
		Effect.gen(function* () {
			const message = yield* renderMail(new Digest({}), { to: ["a@example.com", "b@example.com"] });
			expect(message).toMatchObject({
				to: ["a@example.com", "b@example.com"],
				from: "digest@example.com",
			});
		}),
	);

	it.effect("fails without a recipient", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(renderMail(new Nobody({}), { to: [] }));
			expect(error).toBeInstanceOf(MailError);
			expect(error.message).toContain("no recipient");
		}),
	);

	it.effect("refuses a line break in the subject and anything that isn't an address", () =>
		Effect.gen(function* () {
			const refused = (mail: object, to: string | string[] = "ada@example.com") =>
				Effect.flip(renderMail(mail, { to })).pipe(Effect.map((error) => error.message));
			expect(yield* refused(new WelcomeMail({ name: "Ada\r\nBcc: eve@evil.test" }))).toContain(
				"line break",
			);
			expect(
				yield* refused(new WelcomeMail({ name: "Ada" }), "ada@example.com\nBcc: eve@evil.test"),
			).toContain("is not an email address");
			expect(yield* refused(new WelcomeMail({ name: "Ada" }), "ada")).toContain(
				"is not an email address",
			);
			expect(yield* refused(new Digest({}), ["a@example.com", "a@b, c@d"])).toContain(
				"is not an email address",
			);
			const named = yield* renderMail(new WelcomeMail({ name: "Ada" }), {
				to: "Ada <ada@example.com>",
			});
			expect(named.to).toEqual(["Ada <ada@example.com>"]);
		}),
	);

	it.effect("records sent mail in memory", () =>
		Effect.gen(function* () {
			yield* Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" });
			const sent = yield* (yield* MailOutbox).sent;
			expect(sent.map((m) => [m.to, m.subject])).toEqual([[["ada@example.com"], "Welcome, Ada"]]);
		}).pipe(Effect.provide(Mail.memory)),
	);

	it.effect("logs mail with the log driver", () =>
		Effect.gen(function* () {
			logged.length = 0;
			yield* Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" });
			expect(logged).toEqual(["Mail to ada@example.com: Welcome, Ada"]);
		}).pipe(Effect.provide([Mail.log, collect])),
	);

	it.effect("says where Observe shows the mail in space dev", () =>
		Effect.gen(function* () {
			logged.length = 0;
			yield* Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" });
			expect(logged).toEqual([
				"Mail to ada@example.com: Welcome, Ada (preview at http://localhost:4318/mail)",
			]);
		}).pipe(
			Effect.provide([platformMail({ dev: true }), collect]),
			Effect.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown({ SPACE_OBSERVE_URL: "http://localhost:4318/" }),
				),
			),
		),
	);

	it.effect("keeps the mail off the span unless the App runs in space dev", () =>
		Effect.gen(function* () {
			const attributesWith = (layer: Layer.Layer<Mail>) =>
				Effect.gen(function* () {
					const span = yield* Effect.currentSpan;
					const mail = yield* Mail;
					yield* mail.send({ to: ["ada@example.com"], subject: "Hi", html: "<a>secret</a>" });
					return Object.fromEntries(span.attributes);
				}).pipe(Effect.withSpan("Mail Test"), Effect.provide(layer));
			expect((yield* attributesWith(platformMail({ dev: true })))["mail.html"]).toBe(
				"<a>secret</a>",
			);
			expect(yield* attributesWith(Mail.log)).toEqual({ "mail.recipients": 1 });
		}),
	);

	it.effect("fails a send of a deployed App that has no driver, naming no address", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" }),
			);
			expect(error._tag).toBe("MailError");
			expect(error.message).toContain("WelcomeMail wasn't sent: the App has no Mail driver");
			expect(error.message).not.toContain("ada@example.com");
		}).pipe(Effect.provide(platformMail({}))),
	);

	describe("resend", () => {
		const requests: {
			url: string;
			auth: string | undefined;
			key: string | undefined;
			body: unknown;
		}[] = [];
		const client = (...statuses: number[]) =>
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request) =>
					Effect.sync(() => {
						const body = request.body;
						requests.push({
							url: request.url,
							auth: request.headers.authorization,
							key: request.headers["idempotency-key"],
							body:
								body._tag === "Uint8Array"
									? JSON.parse(new TextDecoder().decode(body.body))
									: undefined,
						});
						const status = statuses[Math.min(requests.length, statuses.length) - 1]!;
						return HttpClientResponse.fromWeb(request, new Response("{}", { status }));
					}),
				),
			);
		const resend = (...statuses: number[]) =>
			Mail.resend({
				apiKey: Redacted.make("re_test"),
				from: "Shop <hello@example.com>",
			}).pipe(Layer.provide(client(...statuses)));

		it.effect("posts the message to Resend's API", () =>
			Effect.gen(function* () {
				requests.length = 0;
				yield* Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" });
				expect(requests).toHaveLength(1);
				expect(requests[0]).toMatchObject({
					url: "https://api.resend.com/emails",
					auth: "Bearer re_test",
					body: {
						from: "Shop <hello@example.com>",
						to: ["ada@example.com"],
						subject: "Welcome, Ada",
						text: "Hi Ada",
					},
				});
			}).pipe(Effect.provide(resend(200))),
		);

		it.effect("reads RESEND_KEY and MAIL_FROM_* when given no options", () =>
			Effect.gen(function* () {
				requests.length = 0;
				yield* Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" });
				expect(requests[0]).toMatchObject({
					auth: "Bearer re_env",
					body: { from: "Shop <hello@example.com>" },
				});
			}).pipe(
				Effect.provide(Mail.resend().pipe(Layer.provide(client(200)))),
				Effect.provide(
					ConfigProvider.layer(
						ConfigProvider.fromUnknown({
							RESEND_KEY: "re_env",
							MAIL_FROM_ADDRESS: "hello@example.com",
							MAIL_FROM_NAME: "Shop",
						}),
					),
				),
			),
		);

		it.effect("boots without RESEND_KEY and says what it needs on send", () =>
			Effect.gen(function* () {
				const error = yield* Effect.flip(
					Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" }),
				);
				expect(error).toBeInstanceOf(MailError);
				expect(error.message).toContain("set RESEND_KEY");
			}).pipe(
				Effect.provide(Mail.resend().pipe(Layer.provide(client(200)))),
				Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
			),
		);

		it.effect("fails with a MailError when Resend never answers", () =>
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(
					Effect.flip(Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" })),
				);
				yield* TestClock.adjust("31 seconds");
				expect(yield* Fiber.join(fiber)).toBeInstanceOf(MailError);
			}).pipe(
				Effect.provide(
					Mail.resend({ apiKey: Redacted.make("re_test"), from: "hello@example.com" }).pipe(
						Layer.provide(
							Layer.succeed(
								HttpClient.HttpClient,
								HttpClient.make(() => Effect.never),
							),
						),
					),
				),
			),
		);

		it.effect("fails with a MailError when Resend refuses, without trying again", () =>
			Effect.gen(function* () {
				requests.length = 0;
				const error = yield* Effect.flip(
					Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" }),
				);
				expect(error).toBeInstanceOf(MailError);
				expect(requests).toHaveLength(1);
			}).pipe(Effect.provide(resend(422))),
		);

		it.effect("tries a 429 and a 503 again, under one idempotency key", () =>
			Effect.gen(function* () {
				requests.length = 0;
				const fiber = yield* Effect.forkChild(
					Mail.send(new WelcomeMail({ name: "Ada" }), { to: "ada@example.com" }),
				);
				yield* TestClock.adjust("5 seconds");
				yield* Fiber.join(fiber);
				expect(requests).toHaveLength(3);
				expect(requests[0]!.key).toMatch(/^[0-9a-f-]{36}$/);
				expect(new Set(requests.map((request) => request.key)).size).toBe(1);
			}).pipe(Effect.provide(resend(429, 503, 200))),
		);

		it.effect("gives up after two more tries, and sends the caller's key", () =>
			Effect.gen(function* () {
				requests.length = 0;
				const fiber = yield* Effect.forkChild(
					Effect.flip(
						Mail.send(new WelcomeMail({ name: "Ada" }), {
							to: "ada@example.com",
							idempotencyKey: "welcome/7",
						}),
					),
				);
				yield* TestClock.adjust("5 seconds");
				expect(yield* Fiber.join(fiber)).toBeInstanceOf(MailError);
				expect(requests.map((request) => request.key)).toEqual(Array(3).fill("welcome/7"));
			}).pipe(Effect.provide(resend(503))),
		);
	});
});
