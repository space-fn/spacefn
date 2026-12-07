// GET /lang/fr: keeps French in the `lang` cookie (Locale.cookie reads it) and goes back
// to the page it came from. Lang.switch does the same in browser code, but a Page's
// update can't call it, so the palette links here.
import { Effect, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { Endpoint, redirect } from "spacefn";

import { backTo } from "#modules/users/visit.ts";
import { locales } from "#space/web/lang/index.ts";

/** The referring page's path on this site, else home. */
const cameFrom = (referer: string | undefined, host: string | undefined) => {
	if (referer === undefined) return "/";
	const url = URL.parse(referer);
	return url !== null && url.host === host ? backTo(url.pathname + url.search) : "/";
};

export default Endpoint.get({
	access: "anyone",
	params: { locale: Schema.Literals(locales) },
}).handle(({ params }) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const back = cameFrom(request.headers.referer, request.headers.host);
		return HttpServerResponse.setCookieUnsafe(redirect(back), "lang", params.locale, {
			path: "/",
			sameSite: "lax",
			maxAge: "365 days",
		});
	}),
);
