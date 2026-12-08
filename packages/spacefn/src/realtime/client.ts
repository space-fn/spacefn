/**
 * The browser's side of an `"rpc"` Channel: its messages while a Page shows
 * it, reconnecting with a backoff after the connection breaks. Browser-safe.
 */
import { Context, Data, Effect, Option, Predicate, Schedule, Stream } from "effect";
import { Subscription } from "effect/ui";

import { channelRpc, paramsOfPath, Reconnected, type ChannelInfo } from "./channel.ts";

/** Subscribes to a Channel. The browser's calls the server; the server has none. */
export class ChannelClient extends Context.Service<
	ChannelClient,
	{
		/** The messages broadcast to these params from now on, and `Reconnected` after each break. */
		readonly subscribe: (
			info: ChannelInfo,
			params: Readonly<Record<string, string>>,
		) => Stream.Stream<unknown>;
	}
>()("spacefn/ChannelClient") {}

/** The stream ended or broke: subscribe again. */
class Dropped extends Data.TaggedError("Dropped")<{}> {}

const isOpened = (message: unknown) => Predicate.isTagged(message, "~spacefn/ChannelOpened");
const refused = (error: unknown) =>
	Predicate.isTagged(error, "Unauthorized") ||
	Predicate.isTagged(error, "Forbidden") ||
	Predicate.isTagged(error, "NotFound");

/** Waits 1 second after a break, doubling up to 30, and starts over once a subscription opens. */
const backoff = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]);

/**
 * A {@link ChannelClient} over the RPC client: `call(tag, params)` streams the
 * Channel's RPC. A refused subscription ends, logged; any other break
 * reconnects, and the Page gets `Reconnected` once it is open again.
 */
export const rpcChannelClient = (
	call: (tag: string, payload: unknown) => Stream.Stream<unknown, unknown>,
): ChannelClient["Service"] => ({
	subscribe: (info, params) =>
		Stream.suspend(() => {
			let opened = false;
			let refusedOnce = false;
			// Suspended, so each retry calls again.
			const once = Stream.suspend(() => call(channelRpc(info.path), params)).pipe(
				Stream.map((message) => {
					if (!isOpened(message)) return Option.some(message);
					const again = opened;
					opened = true;
					return again ? Option.some(Reconnected.make({ channel: info.path })) : Option.none();
				}),
				Stream.filter(Option.isSome),
				Stream.map((message) => message.value),
				Stream.catchIf(refused, (error) => {
					refusedOnce = true;
					return Stream.fromEffect(
						Effect.logWarning(`Channel ${info.path} refused the subscription`, error),
					).pipe(Stream.drain);
				}),
				Stream.catch(() => Stream.empty),
				// Ended or broke: subscribe again, unless access refused it.
				Stream.concat(
					Stream.suspend(() => (refusedOnce ? Stream.empty : Stream.fail(new Dropped()))),
				),
			);
			return once.pipe(Stream.retry(backoff), Stream.orDie);
		}),
});

/**
 * A Page's Subscription to a Channel, keyed on its params: new params close
 * the old subscription before the new one opens. Without a {@link ChannelClient}
 * (on the server) it sends nothing.
 */
export const channelSubscription = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
): Subscription.Subscription<unknown> => {
	const names = paramsOfPath(info.path);
	return Subscription.make(
		`channel ${info.path}`,
		names.map((name) => params[name] ?? ""),
		(values) =>
			Stream.unwrap(
				Effect.map(Effect.serviceOption(ChannelClient), (client) =>
					Option.match(client, {
						onNone: () => Stream.empty,
						onSome: (found) =>
							found.subscribe(
								info,
								Object.fromEntries(names.map((name, at) => [name, values[at]!])),
							),
					}),
				),
			),
	);
};
