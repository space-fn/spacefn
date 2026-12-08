import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { Mail, Mailable, mailerBinding, MailDriver, Mailer } from "../src/services/mail/index.ts";
import { signRequest } from "../src/services/mail/sigv4.ts";

const Outgoing = Mailer.make("outgoing", { domain: "mail.example.com" });

class Invoice extends Mailable.Class<Invoice>("Invoice")(
	{ from: Schema.optional(Schema.String) },
	{
		from: (mail) => mail.from ?? "Shop <no-reply@mail.example.com>",
		subject: () => "Your invoice",
		view: (h) => h.p("Attached."),
		attachments: () => [Mail.attach({ filename: "invoice.txt", content: "Total: 10" })],
	},
) {}

const requests: { url: string; headers: Record<string, string>; body: any }[] = [];
const client = Layer.succeed(
	HttpClient.HttpClient,
	HttpClient.make((request) =>
		Effect.sync(() => {
			const body = request.body;
			requests.push({
				url: request.url,
				headers: request.headers,
				body:
					body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(body.body)) : undefined,
			});
			return HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }));
		}),
	),
);

const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" };
const ses = (
	options: Parameters<typeof MailDriver.ses>[1] = { region: "eu-west-1", credentials },
) => MailDriver.ses(Outgoing, options).pipe(Layer.provide([Outgoing.layer, client]));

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

	it("keeps Mail.sender as an alias named after its domain", () => {
		// oxlint-disable-next-line typescript/no-deprecated
		expect(Mail.sender({ domain: "mail.example.com" }).domain).toBe("mail.example.com");
	});
});

describe("sigv4", () => {
	it("signs AWS's get-vanilla example", async () => {
		const headers = await signRequest({
			method: "GET",
			url: "https://example.amazonaws.com/",
			headers: {},
			body: "",
			region: "us-east-1",
			service: "service",
			credentials: {
				accessKeyId: "AKIDEXAMPLE",
				secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
			},
			now: new Date("2015-08-30T12:36:00Z"),
		});
		expect(headers.authorization).toBe(
			"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
		);
	});
});

describe("MailDriver.ses", () => {
	it.effect("posts a signed raw message to SES, with every recipient", () =>
		Effect.gen(function* () {
			requests.length = 0;
			yield* Mail.send(new Invoice({}), {
				to: "Ada <ada@example.com>",
				cc: "books@example.com",
				bcc: ["audit@example.com"],
			});
			expect(requests).toHaveLength(1);
			const [request] = requests;
			expect(request!.url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
			expect(request!.headers.authorization).toMatch(
				/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
			);
			expect(request!.body).toMatchObject({
				FromEmailAddress: "no-reply@mail.example.com",
				Destination: {
					ToAddresses: ["ada@example.com"],
					CcAddresses: ["books@example.com"],
					BccAddresses: ["audit@example.com"],
				},
			});
			const raw = atob(request!.body.Content.Raw.Data);
			expect(raw).toContain("To: Ada <ada@example.com>");
			expect(raw).toContain("Cc: books@example.com");
			expect(raw).not.toContain("audit@example.com");
			expect(raw).toContain('filename="invoice.txt"');
		}).pipe(Effect.provide(ses())),
	);

	it.effect("refuses a sender off the Mailer's domain", () =>
		Effect.gen(function* () {
			requests.length = 0;
			const error = yield* Effect.flip(
				Mail.send(new Invoice({ from: "billing@example.com" }), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: ["audit@example.com"],
				}),
			);
			expect(error.message).toContain("not on the Mailer's domain, mail.example.com");
			expect(requests).toHaveLength(0);
		}).pipe(Effect.provide(ses())),
	);

	it.effect("says which variables it needs when it has no credentials", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Mail.send(new Invoice({}), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: ["audit@example.com"],
				}),
			);
			expect(error.message).toContain("AWS_ACCESS_KEY_ID");
		}).pipe(
			Effect.provide(ses({})),
			Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
		),
	);

	it.effect("reads the role's credentials and region from the environment", () =>
		Effect.gen(function* () {
			requests.length = 0;
			yield* Mail.send(new Invoice({}), {
				to: "ada@example.com",
				cc: "books@example.com",
				bcc: ["audit@example.com"],
			});
			expect(requests[0]!.url).toContain("email.us-east-2.amazonaws.com");
			expect(requests[0]!.headers["x-amz-security-token"]).toBe("token");
		}).pipe(
			Effect.provide(ses({})),
			Effect.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown({
						AWS_ACCESS_KEY_ID: "AKID",
						AWS_SECRET_ACCESS_KEY: "secret",
						AWS_SESSION_TOKEN: "token",
						AWS_REGION: "us-east-2",
					}),
				),
			),
		),
	);
});
