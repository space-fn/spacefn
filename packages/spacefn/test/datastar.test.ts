import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";

import { html, raw } from "../src/html.ts";
import { Endpoint, type Method } from "../src/http/route.ts";
import { Datastar, encodeEvent } from "../src/pages/datastar.ts";
import { serve as serveApp } from "./serve.ts";

const verbs = { GET: Endpoint.get, POST: Endpoint.post } as const;

/** A route file answering each method with its Effect. */
const serve = (
	methods: Partial<Record<Method & keyof typeof verbs, Effect.Effect<unknown, unknown, any>>>,
) =>
	serveApp({
		routes: [
			{
				path: "/ds",
				params: [],
				file: "app/routes/ds.ts",
				module: {
					default: Object.entries(methods).map(([method, effect]) =>
						verbs[method as keyof typeof verbs]({ access: "anyone" }).handle(() => effect!),
					),
				},
			},
		],
	});

describe("Datastar events", () => {
	it("keeps a script's text from changing how its element is read", () => {
		const [, , line] = Datastar.executeScript('a("<!--<script>"); b("</SCRIPT>")').data;
		expect(line).toBe(
			'elements <script data-effect="el.remove()">a("<\\!--<\\script>"); b("<\\/SCRIPT>")</script>',
		);
	});

	it("refuses an event made by hand that would write a second field or event", () => {
		const event = { event: "datastar-patch-elements", data: ["elements <p>hi</p>"] } as const;
		const smuggled = "elements <p>\n\nevent: datastar-patch-elements\ndata: elements <script>";
		expect(() => encodeEvent({ ...event, data: [smuggled] })).toThrow(/data line can't contain/);
		expect(() => encodeEvent({ ...event, event: "a\nb" as never })).toThrow(/event name can't/);
		expect(() => encodeEvent({ ...event, retry: 1.5 })).toThrow(/whole number/);
	});

	it("writes patch-elements with one data line per line of HTML", () => {
		const event = Datastar.patchElements(raw('<ul id="todos">\n<li>a</li>\n</ul>'));
		expect(encodeEvent(event)).toBe(
			[
				"event: datastar-patch-elements",
				'data: elements <ul id="todos">',
				"data: elements <li>a</li>",
				"data: elements </ul>",
				"",
				"",
			].join("\n"),
		);
	});

	it("writes only the options that differ from Datastar's defaults", () => {
		const event = Datastar.patchElements(html`<li>b</li>`, {
			selector: "#todos",
			mode: "append",
			useViewTransition: true,
			id: "7",
		});
		expect(encodeEvent({ ...event, retry: 2000 })).toBe(
			[
				"event: datastar-patch-elements",
				"id: 7",
				"retry: 2000",
				"data: selector #todos",
				"data: mode append",
				"data: useViewTransition true",
				"data: elements <li>b</li>",
				"",
				"",
			].join("\n"),
		);
		expect(
			encodeEvent(Datastar.patchElements(html`<p></p>`, { mode: "outer", namespace: "html" })),
		).toBe("event: datastar-patch-elements\ndata: elements <p></p>\n\n");
	});

	it("writes signals, removals and scripts", () => {
		expect(encodeEvent(Datastar.patchSignals({ count: 1 }, { onlyIfMissing: true }))).toBe(
			'event: datastar-patch-signals\ndata: onlyIfMissing true\ndata: signals {"count":1}\n\n',
		);
		expect(encodeEvent(Datastar.removeElements("#todo-1"))).toBe(
			"event: datastar-patch-elements\ndata: selector #todo-1\ndata: mode remove\n\n",
		);
		expect(encodeEvent(Datastar.executeScript('alert("</script>")'))).toBe(
			[
				"event: datastar-patch-elements",
				"data: selector body",
				"data: mode append",
				'data: elements <script data-effect="el.remove()">alert("<\\/script>")</script>',
				"",
				"",
			].join("\n"),
		);
	});

	it("refuses a selector that would break the stream", () => {
		expect(() => Datastar.removeElements("#a\ndata: elements <script>")).toThrow(/line break/);
	});
});

describe("Datastar.sse", () => {
	it("answers with an event stream", async () => {
		const app = serve({ POST: Datastar.sse([Datastar.patchSignals({ saved: true })]) });
		const response = await app.fetch("/ds", { method: "POST" });
		expect(response.headers.get("content-type")).toBe("text/event-stream");
		expect(response.headers.get("cache-control")).toBe("no-cache");
		expect(await response.text()).toBe(
			'event: datastar-patch-signals\ndata: signals {"saved":true}\n\n',
		);
		await app.dispose();
	});

	it("streams events from a Stream until it ends", async () => {
		const events = Stream.make(1, 2).pipe(
			Stream.map((n) => Datastar.patchElements(html`<p id="n">${n}</p>`)),
		);
		const app = serve({ GET: Datastar.sse(events) });
		expect(await (await app.fetch("/ds")).text()).toBe(
			'event: datastar-patch-elements\ndata: elements <p id="n">1</p>\n\n' +
				'event: datastar-patch-elements\ndata: elements <p id="n">2</p>\n\n',
		);
		await app.dispose();
	});
});

describe("Datastar.signals", () => {
	const Signals = Schema.Struct({ title: Schema.String });
	const echo = Effect.gen(function* () {
		const fromDatastar = yield* Datastar.isRequest;
		const { title } = yield* Datastar.signals(Signals);
		return { fromDatastar, title };
	});

	it("reads the datastar query parameter on GET and the JSON body otherwise", async () => {
		const app = serve({ GET: echo, POST: echo });
		const query = encodeURIComponent(JSON.stringify({ title: "get" }));
		const get = await app.fetch(`/ds?datastar=${query}`, {
			headers: { "datastar-request": "true" },
		});
		expect(await get.json()).toEqual({ fromDatastar: true, title: "get" });
		const post = await app.fetch("/ds", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ title: "post" }),
		});
		expect(await post.json()).toEqual({ fromDatastar: false, title: "post" });
		await app.dispose();
	});

	it("is a 400 when the signals don't match", async () => {
		const app = serve({ POST: echo });
		const response = await app.fetch("/ds", { method: "POST", body: "{}" });
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({
			error: "BadRequest",
			message: "Invalid signals",
		});
		await app.dispose();
	});
});
