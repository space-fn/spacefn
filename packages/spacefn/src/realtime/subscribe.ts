/** A subscriber's side of a Channel on the server: `access` once, then the Bus topic of its params. */
import { Effect, type Scope, Stream } from "effect";

import type { Forbidden, NotFound, Unauthorized } from "../errors.ts";
import { checkSignedIn, runCheck } from "../http/access.ts";
import { Bus } from "../services/bus.ts";
import type { User } from "../ui/access.ts";
import { channelTopic, type ChannelInfo } from "./channel.ts";

/** The user `access` let in, checked once: a user refused later keeps the stream until it closes. */
export const admit = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
): Effect.Effect<User | undefined, Unauthorized | Forbidden | NotFound> =>
	Effect.gen(function* () {
		const user = yield* checkSignedIn(info.access);
		yield* runCheck(info.access, { user, payload: params, params });
		return user;
	});

/**
 * The messages broadcast to a Channel's params from now on, as the Bus
 * carries them (encoded JSON), once `access` lets the caller in. The
 * subscription is open before the first message is read.
 */
export const openChannel = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
): Effect.Effect<Stream.Stream<string>, Unauthorized | Forbidden | NotFound, Bus | Scope.Scope> =>
	Effect.gen(function* () {
		yield* admit(info, params);
		const messages = yield* Bus.subscribe(channelTopic(info.path, params)).pipe(Effect.orDie);
		return Stream.orDie(messages);
	});
