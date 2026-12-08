/**
 * `"sse"` Channels: a `text/event-stream` GET at `/_space/channels/<path>?<params>`,
 * each message an event named by its `_tag`, its data the message's JSON.
 */
import { Effect, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { BadRequest, NotFound } from "../errors.ts";
import { handleErrors } from "../http/respond.ts";
import { Bus } from "../services/bus.ts";
import { CHANNELS_PATH, type ChannelInfo } from "./channel.ts";
import { admit, channelMessages } from "./subscribe.ts";

/** The first thing sent: the subscription is open, and every later broadcast arrives. */
export const SSE_OPEN = ": open\n\n";
const KEEPALIVE = ": keepalive\n\n";

/** One message as an event: named by its `_tag`, or `message` without one. */
export const sseEvent = (json: string): string => {
	const tag = (JSON.parse(json) as { readonly _tag?: unknown } | null)?._tag;
	const name = typeof tag === "string" && /^[^\r\n]+$/.test(tag) ? tag : "message";
	return `event: ${name}\ndata: ${json}\n\n`;
};

/** The `"sse"` Channels' route, when the App has any. */
export const sseChannels = (channels: readonly ChannelInfo[]) =>
	Effect.gen(function* () {
		const byPath = new Map(
			channels.filter((info) => info.transport === "sse").map((info) => [info.path, info]),
		);
		if (byPath.size === 0) return;
		const router = yield* HttpRouter.HttpRouter;
		yield* router.add(
			"GET",
			`${CHANNELS_PATH}/*`,
			handleErrors(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest;
					const url = new URL(request.url, "http://localhost");
					const path = decodeURIComponent(url.pathname.slice(CHANNELS_PATH.length + 1));
					const info = byPath.get(path);
					if (!info) return yield* new NotFound({ message: `No Channel ${path}` });
					const params = (yield* Schema.decodeUnknownEffect(info.params)(
						Object.fromEntries(url.searchParams),
					).pipe(
						Effect.mapError(
							() => new BadRequest({ message: `Channel ${path} needs its params in the query` }),
						),
					)) as Readonly<Record<string, string>>;
					const user = yield* admit(info, params);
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
				}),
			),
		);
	});
