import { Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { Endpoint } from "spacefn";

// GET /robots.txt: crawl everything, starting from the sitemap.
export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const origin = new URL(request.url, `http://${request.headers.host ?? "localhost"}`).origin;
		return HttpServerResponse.text(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
	}),
);
