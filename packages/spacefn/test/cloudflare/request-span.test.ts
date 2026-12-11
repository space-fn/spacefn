import { Effect, Layer, Option, Tracer } from "effect";
import { UrlParams } from "effect/http";
import { App, Endpoint, type SpaceManifest } from "spacefn";
import { describe, expect, it } from "vitest";

import { platform, worker } from "../../src/cloudflare/worker.ts";
import { fakeContext } from "./fakes.ts";

const manifest = {
	name: "todo",
	routes: [
		{
			path: "/hello",
			params: [],
			file: "app/routes/hello.ts",
			module: {
				default: [Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true }))],
			},
		},
	],
	middleware: [],
	resources: [],
	db: [],
} as const satisfies SpaceManifest;

/** The request spans of an App whose entry has `options`, as a tracer sees them. */
const traced = (options: Parameters<typeof App.entry>[1] = {}) => {
	const spans: Tracer.NativeSpan[] = [];
	const tracer = Tracer.make({
		span: (made) => {
			const span = new Tracer.NativeSpan(made);
			if (span.kind === "server") spans.push(span);
			return span;
		},
	});
	const handler = worker(
		App.entry(
			{ ...manifest, capabilities: platform },
			{
				...options,
				services: [Layer.succeed(Tracer.Tracer, tracer), ...(options.services ?? [])],
			},
		),
	);
	const request = async (path: string, init?: RequestInit) => {
		const { ctx, settle } = fakeContext();
		const response = await handler.fetch!(
			new Request(`https://app.test${path}`, init) as any,
			{},
			ctx,
		);
		await (response as unknown as Response).text();
		await settle();
		return (response as unknown as Response).status;
	};
	return { spans, request };
};

const parent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331";

describe("the request span", () => {
	it("starts its own trace whatever parent a visitor names", async () => {
		const { spans, request } = traced();
		await request("/hello", { headers: { traceparent: `${parent}-00` } });
		await request("/hello", { headers: { traceparent: `${parent}-01` } });
		await request("/hello", {
			headers: { b3: "0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-0" },
		});
		expect(spans.map((span) => [Option.isNone(span.parent), span.sampled])).toEqual([
			[true, true],
			[true, true],
			[true, true],
		]);
		expect(new Set(spans.map((span) => span.traceId)).size).toBe(3);
	});

	it("joins the caller's trace when the App trusts the header", async () => {
		const { spans, request } = traced({ trustTraceParent: true });
		await request("/hello", { headers: { traceparent: `${parent}-01` } });
		expect(spans[0]?.traceId).toBe("0af7651916cd43dd8448eb211c80319c");
		expect(Option.getOrUndefined(spans[0]!.parent)?.spanId).toBe("b7ad6b7169203331");
	});

	it("leaves the values of secret query parameters out", async () => {
		const { spans, request } = traced({
			services: [Layer.succeed(UrlParams.CurrentRedactedNames, ["invite"])],
		});
		await request("/hello?token=reset-123&Code=abc&invite=xyz&page=2&X-Amz-Signature=s3");
		const attributes = Object.fromEntries(spans[0]!.attributes);
		const stored = [attributes["url.full"], attributes["url.query"]].map(String).join(" ");
		for (const secret of ["reset-123", "abc", "xyz", "s3"]) expect(stored).not.toContain(secret);
		expect(attributes["url.query"]).toContain("page=2");
	});

	it("names a method it does not know OTHER", async () => {
		const { spans, request } = traced();
		await request("/hello", { method: "PROPFIND" });
		await request("/nowhere", { method: "PROPFIND" });
		await request("/nowhere");
		expect(spans.map((span) => span.name)).toEqual(["Endpoint OTHER /hello", "OTHER *", "GET *"]);
	});
});
