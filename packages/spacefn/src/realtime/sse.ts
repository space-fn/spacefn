/**
 * `"sse"` Channels: a `text/event-stream` GET at `/_space/channels/<path>?<params>`,
 * each message an event named by its `_tag`, its data the message's JSON.
 */
import { Effect, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

import { Bus } from "../services/bus.ts";
import type { User } from "../ui/access.ts";
import type { ChannelInfo } from "./channel.ts";
import { channelMessages } from "./subscribe.ts";

/** The first thing sent: the subscription is open, and every later broadcast arrives. */
export const SSE_OPEN = ": open\n\n";
const KEEPALIVE = ": keepalive\n\n";

/** One message as an event: named by its `_tag`, or `message` without one. */
export const sseEvent = (json: string): string => {
	const tag = (JSON.parse(json) as { readonly _tag?: unknown } | null)?._tag;
	const name = typeof tag === "string" && /^[^\r\n]+$/.test(tag) ? tag : "message";
	return `event: ${name}\ndata: ${json}\n\n`;
};

/** The event stream of a subscriber `admit` let in. */
export const sseResponse = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
	user: User | undefined,
) =>
	Effect.gen(function* () {
		const bus = yield* Bus;
		const events = Stream.unwrap(
			Effect.map(channelMessages(info, params, user), (messages) =>
				Stream.concat(Stream.make(SSE_OPEN), Stream.map(messages, sseEvent)),
			),
		).pipe(
			Stream.provideService(Bus, bus),
			// A comment every 15 seconds, so proxies don't close an idle connection.
			Stream.merge(Stream.as(Stream.tick("15 seconds"), KEEPALIVE).pipe(Stream.drop(1)), {
				haltStrategy: "left",
			}),
		);
		return HttpServerResponse.stream(Stream.encodeText(events), {
			contentType: "text/event-stream",
			headers: { "cache-control": "no-cache", "x-accel-buffering": "no" },
		});
	});
