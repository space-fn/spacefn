// An SMTP client for the SMTP driver, over node:net and node:tls: one
// connection per send, closed after it. https://www.rfc-editor.org/rfc/rfc5321
import type { Socket } from "node:net";

import { Config, Duration, Effect, Option, Redacted } from "effect";

import type { DurationInput } from "../../duration.ts";
import { defaultSender, senderOf, settingsOf } from "./env.ts";
import { MailError, type MailMessage, type MailShape, MiB } from "./message.ts";
import { bareAddress, base64, buildMime } from "./mime.ts";

type Secret = string | Redacted.Redacted<string>;

export interface SmtpOptions<E = never, R = never> {
	/** Default: the `MAIL_HOST` variable. */
	readonly host?: string;
	/** Default: the `MAIL_PORT` variable, else 465 when `tls` is `"implicit"`, else 587. */
	readonly port?: number;
	/**
	 * `"implicit"` speaks TLS from the start, `"starttls"` upgrades a plain
	 * connection and fails if the server can't, `"none"` stays plain: for a
	 * local catcher such as Mailpit. Default: `"implicit"` on port 465, else
	 * `"starttls"`.
	 */
	readonly tls?: "implicit" | "starttls" | "none";
	/**
	 * Signs in with AUTH PLAIN, else LOGIN. The password may be an `Env.secret`.
	 * Default: the `MAIL_USERNAME` and `MAIL_PASSWORD` variables, when set.
	 */
	readonly auth?: {
		readonly user: string;
		readonly password: Secret | Effect.Effect<Secret, E, R>;
	};
	/**
	 * The sender when a Mailable doesn't name one: `"Shop <hello@example.com>"`.
	 * Default: the `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` variables.
	 */
	readonly from?: string;
	/** The name it greets the server with. Default: `localhost`. */
	readonly name?: string;
	/** How long a send may take: 30 seconds by default. */
	readonly timeout?: DurationInput;
	/**
	 * The most a mail's attachments may weigh. Default: 18 MiB, which base64
	 * makes about the 25 MB most servers take.
	 */
	readonly maxAttachmentBytes?: number;
}

interface Reply {
	readonly code: number;
	readonly lines: readonly string[];
}

/** A reply the conversation didn't expect: its message names the step, never an address. */
class Refused extends Error {}

/** The most one reply may hold, so a server can't fill the memory. */
const MAX_REPLY = 64 * 1024;

/** Reads the server's replies off a socket, and survives the STARTTLS upgrade. */
class Session {
	private buffer = "";
	private current: string[] = [];
	private readonly replies: Reply[] = [];
	private waiting:
		| { resolve: (reply: Reply) => void; reject: (error: unknown) => void }
		| undefined;
	private failure: unknown;
	private socket: Socket;

	constructor(socket: Socket) {
		this.socket = socket;
		this.listen(socket);
	}

	private readonly onData = (chunk: Buffer | string) => {
		this.buffer += chunk.toString();
		if (this.buffer.length > MAX_REPLY)
			return this.fail(new Refused("The SMTP server's reply is too long"));
		for (let end = this.buffer.indexOf("\r\n"); end >= 0; end = this.buffer.indexOf("\r\n")) {
			const line = this.buffer.slice(0, end);
			this.buffer = this.buffer.slice(end + 2);
			this.current.push(line);
			// `250-…` goes on, `250 …` ends the reply.
			if (/^\d{3}(?: |$)/.test(line)) {
				this.replies.push({
					code: Number(line.slice(0, 3)),
					lines: this.current.map((l) => l.slice(4)),
				});
				this.current = [];
			}
		}
		this.flush();
	};
	private readonly onError = (error: unknown) => this.fail(error);
	private readonly onClose = () => this.fail(new Refused("The SMTP server closed the connection"));

	private listen(socket: Socket) {
		socket.on("data", this.onData).on("error", this.onError).on("close", this.onClose);
	}

	private fail(error: unknown) {
		this.failure ??= error;
		this.flush();
	}

	private flush() {
		const waiting = this.waiting;
		if (!waiting) return;
		if (this.replies.length > 0) {
			this.waiting = undefined;
			waiting.resolve(this.replies.shift()!);
		} else if (this.failure !== undefined) {
			this.waiting = undefined;
			waiting.reject(this.failure);
		}
	}

	read(): Promise<Reply> {
		return new Promise((resolve, reject) => {
			this.waiting = { resolve, reject };
			this.flush();
		});
	}

	write(data: string) {
		this.socket.write(data);
	}

	/** Moves the session onto TLS, after the server agreed to STARTTLS. */
	async upgrade(host: string) {
		const tls = await import(/* @vite-ignore */ "node:tls");
		const plain = this.socket;
		plain.off("data", this.onData).off("error", this.onError).off("close", this.onClose);
		const secure = tls.connect({ socket: plain, servername: host });
		await new Promise<void>((resolve, reject) => {
			secure.once("secureConnect", resolve).once("error", reject);
		});
		this.socket = secure;
		this.listen(secure);
	}

	close() {
		this.socket.destroy();
	}
}

export const open = async (host: string, port: number, implicit: boolean): Promise<Session> => {
	const [net, tls] = await Promise.all([
		import(/* @vite-ignore */ "node:net"),
		import(/* @vite-ignore */ "node:tls"),
	]).catch((cause) => {
		throw new MailError({
			message:
				"Mail.smtp needs node:net, which this Platform lacks: send with Mail.ses, Mail.resend or Mailer.mail",
			cause,
		});
	});
	const socket = implicit
		? tls.connect({ host, port, servername: host })
		: net.connect({ host, port });
	await new Promise<void>((resolve, reject) => {
		socket.once(implicit ? "secureConnect" : "connect", resolve).once("error", reject);
	});
	return new Session(socket);
};

/** The mechanisms after `AUTH` in an EHLO reply, or whether it names `keyword`. */
const capability = (ehlo: Reply, keyword: string): string[] | undefined => {
	for (const line of ehlo.lines) {
		const [name, ...args] = line.trim().split(/\s+/);
		if (name?.toUpperCase() === keyword) return args.map((arg) => arg.toUpperCase());
	}
	return undefined;
};

const utf8 = (value: string) => base64(new TextEncoder().encode(value));

/** A line that starts with a dot gets another, so it can't end the DATA early. */
export const dotStuff = (message: string) =>
	(message.endsWith("\r\n") ? message : `${message}\r\n`).replace(/^\./gm, "..");

export const converse = async (
	session: Session,
	message: MailMessage & { readonly from: string },
	options: {
		host: string;
		tls: string;
		name: string;
		auth: { user: string; password: string } | undefined;
	},
) => {
	const step = async (command: string | undefined, what: string, ...codes: number[]) => {
		if (command !== undefined) session.write(`${command}\r\n`);
		const reply = await session.read();
		if (!codes.includes(reply.code))
			throw new Refused(
				`The SMTP server ${options.host} answered ${what} with ${reply.code} ${reply.lines.join(" ")}`,
			);
		return reply;
	};
	await step(undefined, "the connection", 220);
	let ehlo = await step(`EHLO ${options.name}`, "EHLO", 250);
	if (options.tls === "starttls") {
		if (!capability(ehlo, "STARTTLS"))
			throw new Refused(`The SMTP server ${options.host} doesn't offer STARTTLS`);
		await step("STARTTLS", "STARTTLS", 220);
		await session.upgrade(options.host);
		ehlo = await step(`EHLO ${options.name}`, "EHLO", 250);
	}
	if (options.auth) {
		const { user, password } = options.auth;
		const mechanisms = capability(ehlo, "AUTH") ?? [];
		if (mechanisms.includes("PLAIN"))
			await step(`AUTH PLAIN ${utf8(`\0${user}\0${password}`)}`, "AUTH PLAIN", 235);
		else if (mechanisms.includes("LOGIN")) {
			await step("AUTH LOGIN", "AUTH LOGIN", 334);
			await step(utf8(user), "AUTH LOGIN", 334);
			await step(utf8(password), "AUTH LOGIN", 235);
		} else throw new Refused(`The SMTP server ${options.host} offers neither AUTH PLAIN nor LOGIN`);
	}
	await step(`MAIL FROM:<${bareAddress(message.from)}>`, "MAIL FROM", 250);
	for (const recipient of [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])])
		await step(`RCPT TO:<${bareAddress(recipient)}>`, "a recipient", 250, 251);
	await step("DATA", "DATA", 354);
	session.write(`${dotStuff(buildMime(message))}.\r\n`);
	await step(undefined, "the message", 250);
	// The mail is sent; a server that hangs up without a goodbye doesn't undo that.
	await step("QUIT", "QUIT", 221).catch(() => undefined);
};

/**
 * Sends through an SMTP server, on a Platform with node:net (Node,
 * `space dev`). SMTP has no idempotency key: a send that fails after the
 * server took the message may mail twice when it is tried again.
 */
export const smtp = <E, R>(options: SmtpOptions<E, R> = {}): Effect.Effect<MailShape, E, R> =>
	Effect.gen(function* () {
		let auth: Config.Config<Option.Option<{ user: string; password: string }>> = Config.all({
			user: Config.String("MAIL_USERNAME"),
			password: Config.map(Config.Redacted("MAIL_PASSWORD"), Redacted.value),
		}).pipe(Config.option);
		if (options.auth) {
			const secret = Effect.isEffect(options.auth.password)
				? yield* options.auth.password
				: options.auth.password;
			auth = Config.succeed(
				Option.some({
					user: options.auth.user,
					password: Redacted.isRedacted(secret) ? Redacted.value(secret) : secret,
				}),
			);
		}
		const settings = yield* settingsOf(
			Config.all({
				host:
					options.host === undefined ? Config.String("MAIL_HOST") : Config.succeed(options.host),
				port:
					options.port === undefined
						? Config.option(Config.Port("MAIL_PORT"))
						: Config.succeed(Option.some(options.port)),
				auth,
				from: defaultSender(options.from),
			}),
			"Mail.smtp needs a server: set MAIL_HOST (and MAIL_PORT, MAIL_USERNAME and MAIL_PASSWORD as the server needs), or pass them to Mail.smtp",
		);
		const timeout = options.timeout ?? "30 seconds";
		return {
			maxAttachmentBytes: options.maxAttachmentBytes ?? 18 * MiB,
			send: (message) =>
				Effect.gen(function* () {
					const read = yield* settings;
					const { host } = read;
					const from = yield* senderOf(message, read.from, "Mail.smtp");
					const auth = Option.getOrUndefined(read.auth);
					const tls =
						options.tls ?? (Option.getOrUndefined(read.port) === 465 ? "implicit" : "starttls");
					const port = Option.getOrElse(read.port, () => (tls === "implicit" ? 465 : 587));
					if (auth && tls === "none")
						return yield* new MailError({
							message: `Mail.smtp won't send a password to ${host} without TLS: set tls to "starttls" or "implicit"`,
						});
					const failed = (cause: unknown) =>
						cause instanceof MailError
							? cause
							: new MailError({
									message:
										cause instanceof Refused
											? cause.message
											: `The mail to the SMTP server ${host}:${port} failed`,
									cause,
								});
					yield* Effect.acquireUseRelease(
						Effect.tryPromise({ try: () => open(host, port, tls === "implicit"), catch: failed }),
						(session) =>
							Effect.tryPromise({
								try: () =>
									converse(
										session,
										{ ...message, from },
										{ host, tls, name: options.name ?? "localhost", auth },
									),
								catch: failed,
							}),
						(session) => Effect.sync(() => session.close()),
					).pipe(
						Effect.timeoutOrElse({
							duration: timeout,
							orElse: () =>
								Effect.fail(
									new MailError({
										message: `The SMTP server ${host}:${port} didn't take the mail in ${Duration.format(Duration.fromInputUnsafe(timeout))}`,
									}),
								),
						}),
					);
				}),
		};
	});
