import { createServer, type AddressInfo, type Server } from "node:net";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";

import { Mail, Mailable } from "../src/services/mail/index.ts";
import { converse, dotStuff, open } from "../src/services/mail/smtp.ts";

class Receipt extends Mailable.Class<Receipt>("Receipt")(
	{},
	{
		subject: () => "Your receipt",
		view: (h) => h.p("Thanks."),
	},
) {}

interface Catcher {
	readonly port: number;
	/** The commands it got, and the message after DATA. */
	readonly commands: string[];
	readonly data: string[];
}

/** A stub SMTP server: `answer` replies to each command, else 250. */
const servers: Server[] = [];
const catcher = (
	options: {
		greet?: boolean;
		ehlo?: string[];
		answer?: (command: string) => string | undefined;
	} = {},
) =>
	new Promise<Catcher>((resolve) => {
		const commands: string[] = [];
		const data: string[] = [];
		const server = createServer((socket) => {
			let buffer = "";
			let inData = false;
			socket.on("error", () => {});
			if (options.greet !== false) socket.write("220 catcher ready\r\n");
			socket.on("data", (chunk) => {
				buffer += chunk.toString();
				for (;;) {
					if (inData) {
						const end = buffer.indexOf("\r\n.\r\n");
						if (end < 0) return;
						data.push(buffer.slice(0, end + 2));
						buffer = buffer.slice(end + 5);
						inData = false;
						socket.write("250 queued\r\n");
						continue;
					}
					const end = buffer.indexOf("\r\n");
					if (end < 0) return;
					const command = buffer.slice(0, end);
					buffer = buffer.slice(end + 2);
					commands.push(command);
					const answer = options.answer?.(command);
					if (answer !== undefined) socket.write(`${answer}\r\n`);
					else if (command.startsWith("EHLO")) {
						const lines = ["catcher", ...(options.ehlo ?? [])];
						socket.write(
							lines
								.map((line, i) => `250${i === lines.length - 1 ? " " : "-"}${line}\r\n`)
								.join(""),
						);
					} else if (command === "DATA") {
						inData = true;
						socket.write("354 go on\r\n");
					} else if (command === "QUIT") socket.end("221 bye\r\n");
					else socket.write("250 ok\r\n");
				}
			});
		});
		servers.push(server);
		server.listen(0, "127.0.0.1", () =>
			resolve({ port: (server.address() as AddressInfo).port, commands, data }),
		);
	});

afterEach(() => {
	for (const server of servers.splice(0)) server.close();
});

const message = {
	to: ["ada@example.com"],
	from: "hello@example.com",
	subject: "Hi",
	html: "<p>Hi</p>",
};

describe("Mail.smtp", () => {
	it.live("sends a Mailable to every recipient, naming the Bcc in no header", () =>
		Effect.gen(function* () {
			const server = yield* Effect.promise(() => catcher());
			yield* Mail.send(new Receipt({}), {
				to: "Ada <ada@example.com>",
				cc: "books@example.com",
				bcc: "audit@example.com",
			}).pipe(
				Effect.provide(
					Mail.smtp({
						host: "127.0.0.1",
						port: server.port,
						tls: "none",
						from: "Shop <hello@example.com>",
					}),
				),
			);
			expect(server.commands).toEqual([
				"EHLO localhost",
				"MAIL FROM:<hello@example.com>",
				"RCPT TO:<ada@example.com>",
				"RCPT TO:<books@example.com>",
				"RCPT TO:<audit@example.com>",
				"DATA",
				"QUIT",
			]);
			expect(server.data[0]).toContain("Subject: Your receipt");
			expect(server.data[0]).toContain("Cc: books@example.com");
			expect(server.data[0]).not.toContain("audit@example.com");
		}),
	);

	it.live("reads MAIL_HOST, MAIL_PORT and MAIL_FROM_* when given no options", () =>
		Effect.gen(function* () {
			const server = yield* Effect.promise(() => catcher());
			yield* Mail.send(new Receipt({}), { to: "ada@example.com" }).pipe(
				Effect.provide(Mail.smtp({ tls: "none" })),
				Effect.provide(
					ConfigProvider.layer(
						ConfigProvider.fromUnknown({
							MAIL_HOST: "127.0.0.1",
							MAIL_PORT: String(server.port),
							MAIL_FROM_ADDRESS: "hello@example.com",
						}),
					),
				),
			);
			expect(server.commands).toContain("MAIL FROM:<hello@example.com>");
		}),
	);

	it.effect("boots without MAIL_HOST and says what it needs on send", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip((yield* Mail).send(message));
			expect(error.message).toContain("set MAIL_HOST");
		}).pipe(
			Effect.provide(Mail.smtp()),
			Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
		),
	);

	it.live("fails with a MailError that names the step but no address", () =>
		Effect.gen(function* () {
			const server = yield* Effect.promise(() =>
				catcher({ answer: (c) => (c.startsWith("RCPT") ? "550 no such user" : undefined) }),
			);
			const error = yield* Effect.flip(
				Mail.send(new Receipt({}), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: "audit@example.com",
				}).pipe(
					Effect.provide(
						Mail.smtp({
							host: "127.0.0.1",
							port: server.port,
							tls: "none",
							from: "a@example.com",
						}),
					),
				),
			);
			expect(error._tag).toBe("MailError");
			expect(error.message).toContain("answered a recipient with 550 no such user");
			expect(error.message).not.toContain("ada@example.com");
		}),
	);

	it.live("gives up when the server never answers", () =>
		Effect.gen(function* () {
			const server = yield* Effect.promise(() => catcher({ greet: false }));
			const error = yield* Effect.flip(
				Mail.send(new Receipt({}), {
					to: "ada@example.com",
					cc: "books@example.com",
					bcc: "audit@example.com",
				}).pipe(
					Effect.provide(
						Mail.smtp({
							host: "127.0.0.1",
							port: server.port,
							tls: "none",
							from: "a@example.com",
							timeout: "200 millis",
						}),
					),
				),
			);
			expect(error.message).toContain("didn't take the mail in");
		}),
	);

	it.effect("won't send a password without TLS, and limits attachments to 18 MiB", () =>
		Effect.gen(function* () {
			const mail = yield* Mail;
			expect(mail.maxAttachmentBytes).toBe(18 * 1024 * 1024);
			const error = yield* Effect.flip(mail.send(message));
			expect(error.message).toContain("won't send a password to smtp.example.com without TLS");
		}).pipe(
			Effect.provide(
				Mail.smtp({
					host: "smtp.example.com",
					tls: "none",
					auth: { user: "shop", password: "secret" },
					from: "hello@example.com",
				}),
			),
		),
	);

	it("signs in with AUTH PLAIN, else LOGIN", async () => {
		const plain = await catcher({
			ehlo: ["AUTH LOGIN PLAIN"],
			answer: (c) => (c.startsWith("AUTH") ? "235 welcome" : undefined),
		});
		const login = await catcher({
			ehlo: ["AUTH LOGIN"],
			answer: (c) =>
				c === "AUTH LOGIN" || c === btoa("shop")
					? "334 go on"
					: c === btoa("secret")
						? "235 welcome"
						: undefined,
		});
		const auth = { user: "shop", password: "secret" };
		for (const server of [plain, login]) {
			const session = await open("127.0.0.1", server.port, false);
			await converse(session, message, { host: "127.0.0.1", tls: "none", name: "shop.test", auth });
			session.close();
		}
		expect(plain.commands[1]).toBe(`AUTH PLAIN ${btoa("\0shop\0secret")}`);
		expect(login.commands.slice(1, 4)).toEqual(["AUTH LOGIN", btoa("shop"), btoa("secret")]);
	});

	it("refuses to go on without STARTTLS when it was asked for", async () => {
		const server = await catcher();
		const session = await open("127.0.0.1", server.port, false);
		await expect(
			converse(session, message, {
				host: "127.0.0.1",
				tls: "starttls",
				name: "localhost",
				auth: undefined,
			}),
		).rejects.toThrow("doesn't offer STARTTLS");
		session.close();
		expect(server.commands).toEqual(["EHLO localhost"]);
	});

	it("doubles a dot at the start of a line, and ends on a line break", () => {
		expect(dotStuff(".a\r\nb\r\n..c")).toBe("..a\r\nb\r\n...c\r\n");
	});
});
