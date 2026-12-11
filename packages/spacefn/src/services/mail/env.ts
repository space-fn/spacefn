import { Config, ConfigProvider, Effect, Option } from "effect";

import { MailError } from "./message.ts";

/** The sender from `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME`: `Shop <hello@example.com>`. */
const mailFrom: Config.Config<string> = Config.all({
	address: Config.String("MAIL_FROM_ADDRESS"),
	name: Config.option(Config.String("MAIL_FROM_NAME")),
}).pipe(
	Config.map(({ address, name }) =>
		Option.match(name, { onNone: () => address, onSome: (name) => `${name} <${address}>` }),
	),
);

/** A driver's default sender: the one it was given, else the one in the env, if any. */
export const defaultSender = (from: string | undefined): Config.Config<Option.Option<string>> =>
	from === undefined ? Config.option(mailFrom) : Config.succeed(Option.some(from));

/** The mail's own sender, else the driver's default; a MailError when it has neither. */
export const senderOf = (
	message: { readonly from?: string | undefined },
	fallback: Option.Option<string>,
	driver: string,
): Effect.Effect<string, MailError> =>
	message.from !== undefined
		? Effect.succeed(message.from)
		: Option.match(fallback, {
				onSome: Effect.succeed,
				onNone: () =>
					Effect.fail(
						new MailError({
							message: `${driver} has no sender: set MAIL_FROM_ADDRESS, pass from to ${driver}, or give the Mailable a from`,
						}),
					),
			});

/**
 * Reads a driver's settings from the App's config on each send, not when the
 * App boots: an App that never sends, such as one under test, needs none of
 * them. A missing one fails the send with a MailError that says what to set.
 */
export const settingsOf = <A>(
	config: Config.Config<A>,
	help: string,
): Effect.Effect<Effect.Effect<A, MailError>> =>
	Effect.gen(function* () {
		const provider = yield* ConfigProvider.ConfigProvider;
		return config.pipe(
			Effect.provideService(ConfigProvider.ConfigProvider, provider),
			Effect.mapError((cause) => new MailError({ message: help, cause })),
		);
	});
