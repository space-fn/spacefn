import { Clock, Config, Effect, Option, Redacted, Schedule } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import type { DurationInput } from "../../duration.ts";
import { defaultSender, senderOf, settingsOf } from "./env.ts";
import { MailError, type MailShape, MiB } from "./message.ts";
import { bareAddress, base64, buildMime } from "./mime.ts";
import { type AwsCredentials, signRequest } from "./sigv4.ts";

export interface SesOptions {
	/**
	 * The sender when a Mailable doesn't name one, an identity verified in SES.
	 * Default: the `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` variables.
	 */
	readonly from?: string;
	/** Default: the `AWS_REGION` variable. */
	readonly region?: string;
	/**
	 * Default: the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
	 * `AWS_SESSION_TOKEN` variables.
	 */
	readonly credentials?: {
		readonly accessKeyId: string | Redacted.Redacted<string>;
		readonly secretAccessKey: string | Redacted.Redacted<string>;
		readonly sessionToken?: string | Redacted.Redacted<string>;
	};
	/** How long a send may take, with its retries: 30 seconds by default. */
	readonly timeout?: DurationInput;
	/** How often a send is tried again after a 429, a 5xx or a network error: 2 by default. */
	readonly retries?: number;
}

const reveal = (value: string | Redacted.Redacted<string>) =>
	Redacted.isRedacted(value) ? Redacted.value(value) : value;

/** Read on each send, so a role's rotated credentials are picked up. */
const settingsConfig = (options: SesOptions) =>
	Config.all({
		from: defaultSender(options.from),
		region:
			options.region === undefined ? Config.String("AWS_REGION") : Config.succeed(options.region),
		credentials: options.credentials
			? Config.succeed<AwsCredentials>({
					accessKeyId: reveal(options.credentials.accessKeyId),
					secretAccessKey: reveal(options.credentials.secretAccessKey),
					sessionToken:
						options.credentials.sessionToken === undefined
							? undefined
							: reveal(options.credentials.sessionToken),
				})
			: Config.all({
					accessKeyId: Config.String("AWS_ACCESS_KEY_ID"),
					secretAccessKey: Config.Redacted("AWS_SECRET_ACCESS_KEY"),
					sessionToken: Config.option(Config.Redacted("AWS_SESSION_TOKEN")),
				}).pipe(
					Config.map((c): AwsCredentials => ({
						accessKeyId: c.accessKeyId,
						secretAccessKey: Redacted.value(c.secretAccessKey),
						sessionToken: Option.getOrUndefined(Option.map(c.sessionToken, Redacted.value)),
					})),
				),
	});

/**
 * Sends through Amazon SES's v2 API with a raw MIME message, signed with
 * SigV4 over `fetch`, so it runs on every Platform. SES has no idempotency
 * key: a send that is tried again after a lost answer may mail twice.
 */
export const ses = (
	options: SesOptions = {},
): Effect.Effect<MailShape, never, HttpClient.HttpClient> =>
	Effect.gen(function* () {
		const settings = yield* settingsOf(
			settingsConfig(options),
			"Mail.ses needs AWS credentials and a region: set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and AWS_REGION, or pass them to Mail.ses",
		);
		const client = (yield* HttpClient.HttpClient).pipe(
			HttpClient.filterStatusOk,
			HttpClient.retryTransient({
				times: options.retries ?? 2,
				schedule: Schedule.exponential("250 millis").pipe(
					Schedule.while(HttpClient.retryAfterAtMost("10 seconds")),
				),
			}),
			HttpClient.timeout(options.timeout ?? "30 seconds"),
		);
		return {
			// SES takes 40 MB once encoded; base64 grows a file by a third.
			maxAttachmentBytes: 28 * MiB,
			send: (message) =>
				Effect.gen(function* () {
					const { credentials, region, from: fallback } = yield* settings;
					const from = yield* senderOf(message, fallback, "Mail.ses");
					const url = `https://email.${region}.amazonaws.com/v2/email/outbound-emails`;
					const body = JSON.stringify({
						FromEmailAddress: bareAddress(from),
						Destination: {
							ToAddresses: message.to.map(bareAddress),
							...(message.cc ? { CcAddresses: message.cc.map(bareAddress) } : {}),
							...(message.bcc ? { BccAddresses: message.bcc.map(bareAddress) } : {}),
						},
						Content: {
							Raw: { Data: base64(new TextEncoder().encode(buildMime({ ...message, from }))) },
						},
					});
					const now = new Date(yield* Clock.currentTimeMillis);
					const headers = yield* Effect.promise(() =>
						signRequest({
							method: "POST",
							url,
							headers: { "content-type": "application/json" },
							body,
							region,
							service: "ses",
							credentials,
							now,
						}),
					);
					const { host: _, ...sent } = headers;
					yield* HttpClientRequest.post(url).pipe(
						HttpClientRequest.setHeaders(sent),
						HttpClientRequest.bodyText(body, "application/json"),
						client.execute,
						Effect.mapError((cause) => new MailError({ message: "SES refused the mail", cause })),
					);
				}),
		};
	});
