/** A subscriber's side of a Channel on the server: `access` once, then the Bus topic of its params. */
import { Deferred, Effect, type Scope, Stream } from "effect";

import { checkSignedIn, runCheck } from "../http/access.ts";
import { Unauthorized, type Forbidden, type NotFound } from "../http/errors.ts";
import { Bus } from "../services/bus.ts";
import type { User } from "../ui/access.ts";
import { channelTopic, type ChannelInfo } from "./channel.ts";
import { presenceMessages } from "./presence.ts";

/**
 * The user `access` let in, checked once: a user refused later keeps the
 * stream until it closes. A Presence Channel's members are signed in.
 */
export const admit = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
): Effect.Effect<User | undefined, Unauthorized | Forbidden | NotFound> =>
	Effect.gen(function* () {
		const user = yield* checkSignedIn(info.access);
		if (info.member && user === undefined)
			return yield* new Unauthorized({ message: "Sign in first" });
		yield* runCheck(info.access, { user, payload: params, params });
		return user;
	});

/**
 * What a subscriber `admit` let in gets from now on, each as its JSON: what
 * is broadcast to the Channel's params and, on a Presence Channel, `Here`,
 * `Joining` and `Leaving` as it joins as `user`'s member. Open once this
 * returns, so nothing sent after is missed.
 */
/** Done once the server starts shutting down, which ends every open Channel stream. */
const closing = Deferred.makeUnsafe<void>();

/**
 * @internal Ends every Channel stream of this process, and any opened later, so
 * clients subscribe again to a server that stays up. `serve` calls it on SIGTERM.
 */
export const closeChannels = (): void => void Deferred.doneUnsafe(closing, Effect.void);

export const channelMessages = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
	user: User | undefined,
): Effect.Effect<Stream.Stream<string>, never, Bus | Scope.Scope> =>
	Effect.gen(function* () {
		const bus = yield* Bus;
		const topic = channelTopic(info.path, params);
		const broadcasts = Stream.orDie(yield* Effect.orDie(bus.subscribe(topic))).pipe(
			Stream.interruptWhen(Deferred.await(closing)),
		);
		if (!info.member || user === undefined) return broadcasts;
		const signals = yield* Effect.orDie(bus.join(topic, JSON.stringify(info.member(user))));
		const members = presenceMessages(info.path, Stream.orDie(signals)).pipe(
			Stream.map((message) => JSON.stringify(message)),
		);
		return Stream.merge(members, broadcasts, { haltStrategy: "right" });
	});

/** {@link admit}, then {@link channelMessages}. */
export const openChannel = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
): Effect.Effect<Stream.Stream<string>, Unauthorized | Forbidden | NotFound, Bus | Scope.Scope> =>
	Effect.flatMap(admit(info, params), (user) => channelMessages(info, params, user));
