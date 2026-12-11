// GET /lang/fr: keeps French in the `lang` cookie (Locale.cookie reads it) and goes back
// to the page it came from. The palette's items are links, so they come here rather than
// call Locale.switch in the browser.
import { Effect, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { Endpoint, redirect } from "spacefn";
import { Locale } from "spacefn/ui";

import { backTo } from "#modules/users/visit.ts";
import { locales } from "#space/lang/index.ts";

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
		return Locale.remember(redirect(back), params.locale);
	}),
);
