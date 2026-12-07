import { describe, expect, it } from "@effect/vitest";

import { formatRoutes, routeMethod } from "../../src/infra/commands/route-list.ts";

describe("space route:list", () => {
	it("reads an Endpoint's method from its source", () => {
		expect(routeMethod('export default Endpoint.post({ access: "anyone" })')).toEqual({
			method: "POST",
			kind: "Endpoint",
		});
		expect(routeMethod("export default HttpServerResponse.text('ok')")).toEqual({
			method: "ANY",
			kind: "route",
		});
	});

	it("lines up method, path, kind and file", () => {
		expect(
			formatRoutes([
				{ method: "GET", path: "/health", kind: "Endpoint", file: "app/routes/health.ts" },
				{ method: "GET", path: "/s/:shop", kind: "Page", file: "app/routes/s/[shop]/index.ts" },
			]),
		).toBe(
			[
				"  GET  /health   Endpoint  app/routes/health.ts",
				"  GET  /s/:shop  Page      app/routes/s/[shop]/index.ts",
			].join("\n"),
		);
	});
});
