/**
 * The route of `"sse"` and `"websocket"` Channels: a GET at
 * `/_space/channels/<path>?<params>`, an event stream or a WebSocket upgrade.
 */
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { isSameSite } from "../http/csrf.ts";
import { BadRequest, Forbidden, NotFound } from "../http/errors.ts";
import { handleErrors } from "../http/respond.ts";
import { CHANNELS_PATH, type ChannelInfo } from "./channel.ts";
import { sseResponse } from "./sse.ts";
import { admit } from "./subscribe.ts";
import { openSocket } from "./websocket.ts";

/**
 * The handshake came from a page of this site, by `csrf`'s rule. One with
 * neither header isn't from a browser, so no page could have forged it.
 */
const sameSiteHandshake = (request: HttpServerRequest.HttpServerRequest) => {
	const signals = {
		origin: request.headers["origin"],
		secFetchSite: request.headers["sec-fetch-site"],
	};
	if (signals.origin === undefined && signals.secFetchSite === undefined) return true;
	const own = new URL(request.originalUrl, `http://${request.headers["host"] ?? "localhost"}`)
		.origin;
	return isSameSite(signals, own, []);
};

/** The Channels' route, when the App has any that aren't `"rpc"`. */
export const channelsRoute = (channels: readonly ChannelInfo[]) =>
	Effect.gen(function* () {
		const byPath = new Map(
			channels.filter((info) => info.transport !== "rpc").map((info) => [info.path, info]),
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
					const upgrade = request.headers["upgrade"]?.toLowerCase() === "websocket";
					if (info.transport === "websocket" && !upgrade)
						return HttpServerResponse.text(`Channel ${path} is a WebSocket`, {
							status: 426,
							headers: { upgrade: "websocket" },
						});
					// A browser sends the user's cookies with any page's handshake: only this site's may open one.
					if (info.transport === "websocket" && !sameSiteHandshake(request))
						return yield* new Forbidden({ message: "Cross-site WebSocket refused" });
					const params = (yield* Schema.decodeUnknownEffect(info.params)(
						Object.fromEntries(url.searchParams),
					).pipe(
						Effect.mapError(
							() => new BadRequest({ message: `Channel ${path} needs its params in the query` }),
						),
					)) as Readonly<Record<string, string>>;
					const user = yield* admit(info, params);
					return yield* info.transport === "websocket"
						? openSocket(info, params, user)
						: sseResponse(info, params, user);
				}),
			),
		);
	});
