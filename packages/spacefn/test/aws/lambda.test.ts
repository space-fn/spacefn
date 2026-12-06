import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "node:v8";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { app, clientAddress, Endpoint, Job, Queue, resources, type SpaceManifest } from "spacefn";

import {
	consumeRecords,
	type FunctionUrlEvent,
	lambda,
	platform,
	type SqsRecord,
	sqsBody,
	staticFile,
	toRequest,
	toResult,
} from "../../src/aws/lambda.ts";
import { captureLogs } from "../logs.ts";

// What a Function's environment holds; nothing here reaches AWS.
Object.assign(process.env, {
	SPACE_KV_TABLE: "kv",
	SPACE_BLOB_BUCKET: "blob",
	AWS_REGION: "us-east-1",
	AWS_ACCESS_KEY_ID: "test",
	AWS_SECRET_ACCESS_KEY: "test",
});

const urlEvent = (event: Partial<FunctionUrlEvent> = {}): FunctionUrlEvent => ({
	rawPath: "/",
	requestContext: { domainName: "abc.lambda-url.us-east-1.on.aws", http: { method: "GET" } },
	...event,
});

describe("Function URL events", () => {
	it("become web Requests, with cookies, query and a base64 body", async () => {
		const request = toRequest(
			urlEvent({
				rawPath: "/shops",
				rawQueryString: "page=2",
				headers: { "content-type": "text/plain" },
				cookies: ["a=1", "b=2"],
				body: Buffer.from("hello").toString("base64"),
				isBase64Encoded: true,
				requestContext: {
					domainName: "abc.lambda-url.us-east-1.on.aws",
					http: { method: "POST" },
				},
			}),
		);
		expect(request.url).toBe("https://abc.lambda-url.us-east-1.on.aws/shops?page=2");
		expect(request.headers.get("cookie")).toBe("a=1; b=2");
		expect(await request.text()).toBe("hello");
	});

	it("take the host from a proxy only when the entry trusts one", () => {
		const event = urlEvent({ headers: { "x-forwarded-host": "shop.example.com" } });
		expect(toRequest(event).url).toBe("https://abc.lambda-url.us-east-1.on.aws/");
		expect(toRequest(event, 1).url).toBe("https://shop.example.com/");
		const odd = urlEvent({ headers: { "x-forwarded-host": "evil.test/@x" } });
		expect(toRequest(odd, 1).url).toBe("https://abc.lambda-url.us-east-1.on.aws/");
	});

	it("answer with cookies apart and the body in base64", async () => {
		const headers = new Headers({ "content-type": "text/plain" });
		headers.append("set-cookie", "a=1");
		headers.append("set-cookie", "b=2");
		const result = await toResult(new Response("hi", { status: 201, headers }));
		expect(result).toMatchObject({
			statusCode: 201,
			headers: { "content-type": "text/plain" },
			cookies: ["a=1", "b=2"],
			isBase64Encoded: true,
		});
		expect(Buffer.from(result.body, "base64").toString()).toBe("hi");
	});
});

describe("an event stream", () => {
	const encoder = new TextEncoder();
	const sse = (start: (controller: ReadableStreamDefaultController<Uint8Array>) => void) => {
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({ start, cancel: () => void (cancelled = true) });
		const response = new Response(body, { headers: { "content-type": "text/event-stream" } });
		return { response, cancelled: () => cancelled };
	};
	const text = (result: { readonly body: string }) => Buffer.from(result.body, "base64").toString();

	it("that ends is answered whole", async () => {
		const { response } = sse((controller) => {
			controller.enqueue(encoder.encode("data: one\n\n"));
			setTimeout(() => {
				controller.enqueue(encoder.encode("data: two\n\n"));
				controller.close();
			}, 20);
		});
		expect(text(await toResult(response, 1000))).toBe("data: one\n\ndata: two\n\n");
	});

	it("that never ends is ended with what it sent, and the log says why", async () => {
		const warned: unknown[] = [];
		const original = console.warn;
		console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
		try {
			const { response, cancelled } = sse((controller) =>
				controller.enqueue(encoder.encode("data: first\n\n")),
			);
			const result = await toResult(response, 50);
			expect(result.statusCode).toBe(200);
			expect(text(result)).toBe("data: first\n\n");
			expect(cancelled()).toBe(true);
		} finally {
			console.warn = original;
		}
		expect(String(warned[0])).toContain("can't be served on AWS");
	});
});

describe("lambda", () => {
	const manifest = {
		name: "t",
		middleware: [],
		resources: [],
		db: [],
		routes: [
			{
				path: "/ip",
				params: [],
				file: "app/routes/ip.ts",
				module: {
					default: Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.map(clientAddress, (ip) => ({ ip })),
					),
				},
			},
		],
	} satisfies SpaceManifest;
	const handler = lambda(app(manifest, { services: [platform(manifest), resources(manifest)] }));

	it("answers its Function URL with the caller's address", async () => {
		const result = (await handler(
			urlEvent({
				rawPath: "/ip",
				requestContext: {
					domainName: "abc.lambda-url.us-east-1.on.aws",
					http: { method: "GET", sourceIp: "10.0.0.7" },
				},
			}),
		)) as { statusCode: number; body: string };
		expect(result.statusCode).toBe(200);
		expect(JSON.parse(Buffer.from(result.body, "base64").toString())).toEqual({ ip: "10.0.0.7" });
	});

	it("runs a schedule that has no task as nothing", async () => {
		await expect(handler({ spacefn: "schedule", cron: "0 9 * * 1" })).resolves.toBeUndefined();
	});

	it("builds the app again on the next event after a start that failed", async () => {
		let up = false;
		const flaky = Layer.effectDiscard(
			Effect.suspend(() => (up ? Effect.void : Effect.fail("the database is down"))),
		);
		const handler = lambda(
			app(manifest, { services: [platform(manifest), resources(manifest), flaky] }),
		);
		const event = urlEvent({
			rawPath: "/ip",
			requestContext: { domainName: "app.test", http: { method: "GET", sourceIp: "10.0.0.7" } },
		});
		const status = async () => ((await handler(event)) as { statusCode: number }).statusCode;
		const original = console.error;
		console.error = () => {};
		try {
			expect(await status()).toBe(500);
		} finally {
			console.error = original;
		}
		// The same instance, once what it lacked answers again.
		up = true;
		expect(await status()).toBe(200);
	});
});

describe("the client build's files", () => {
	const root = mkdtempSync(join(tmpdir(), "spacefn-static-"));
	mkdirSync(join(root, "assets"));
	writeFileSync(join(root, "assets", "logo-a1.jpg"), "jpg");
	writeFileSync(join(root, "robots.txt"), "txt");

	it("answer with their type, hashed assets cached for good", async () => {
		const logo = await staticFile(root, "GET", "/assets/logo-a1.jpg");
		expect(logo?.headers.get("content-type")).toBe("image/jpeg");
		expect(logo?.headers.get("cache-control")).toContain("immutable");
		expect(await logo?.text()).toBe("jpg");
		const robots = await staticFile(root, "HEAD", "/robots.txt");
		expect(robots?.headers.get("cache-control")).toBe("no-cache");
		expect(await robots?.text()).toBe("");
	});

	it("answer 304 for a file the browser has, and one range of it with 206", async () => {
		const first = await staticFile(root, "GET", "/robots.txt");
		const etag = first!.headers.get("etag")!;
		const modified = first!.headers.get("last-modified")!;
		expect(first?.headers.get("accept-ranges")).toBe("bytes");
		const same = await staticFile(root, "GET", "/robots.txt", { "if-none-match": etag });
		expect([same?.status, await same?.text()]).toEqual([304, ""]);
		const since = { "if-modified-since": modified };
		expect((await staticFile(root, "GET", "/robots.txt", since))?.status).toBe(304);
		const other = { "if-none-match": '"other"', "if-modified-since": modified };
		expect((await staticFile(root, "GET", "/robots.txt", other))?.status).toBe(200);

		const part = await staticFile(root, "GET", "/robots.txt", { range: "bytes=1-" });
		expect([part?.status, await part?.text()]).toEqual([206, "xt"]);
		expect(part?.headers.get("content-range")).toBe("bytes 1-2/3");
		expect(part?.headers.get("content-length")).toBe("2");
		const last = await staticFile(root, "GET", "/robots.txt", { range: "bytes=-1" });
		expect(await last?.text()).toBe("t");
		const beyond = await staticFile(root, "GET", "/robots.txt", { range: "bytes=9-" });
		expect([beyond?.status, beyond?.headers.get("content-range")]).toEqual([416, "bytes */3"]);
		// A range of another version of the file, or several ranges: all of it.
		const stale = { range: "bytes=1-", "if-range": '"other"' };
		expect((await staticFile(root, "GET", "/robots.txt", stale))?.status).toBe(200);
		const fresh = { range: "bytes=1-", "if-range": etag };
		expect((await staticFile(root, "GET", "/robots.txt", fresh))?.status).toBe(206);
		const many = await staticFile(root, "GET", "/robots.txt", { range: "bytes=0-0,2-2" });
		expect([many?.status, await many?.text()]).toEqual([200, "txt"]);
	});

	it("leave the rest to the app, paths outside the build included", async () => {
		expect(await staticFile(root, "POST", "/robots.txt")).toBeUndefined();
		expect(await staticFile(root, "GET", "/missing.txt")).toBeUndefined();
		expect(await staticFile(root, "GET", "/assets")).toBeUndefined();
		expect(await staticFile(root, "GET", "/%2e%2e/%2e%2e/etc/passwd")).toBeUndefined();
		expect(await staticFile(root, "GET", "/%E0%A4%A")).toBeUndefined();
	});

	it("follow a symlink only to a file inside the build", async () => {
		const outside = mkdtempSync(join(tmpdir(), "spacefn-secret-"));
		writeFileSync(join(outside, "secret.txt"), "secret");
		symlinkSync(join(outside, "secret.txt"), join(root, "leak.txt"));
		symlinkSync(outside, join(root, "out"));
		symlinkSync(join(root, "robots.txt"), join(root, "robots-link.txt"));
		expect(await staticFile(root, "GET", "/leak.txt")).toBeUndefined();
		expect(await staticFile(root, "GET", "/out/secret.txt")).toBeUndefined();
		expect(await (await staticFile(root, "GET", "/robots-link.txt"))?.text()).toBe("txt");
	});

	it("keep dotfiles to themselves, /.well-known/ apart", async () => {
		mkdirSync(join(root, ".vite"));
		mkdirSync(join(root, ".well-known"));
		writeFileSync(join(root, ".vite", "manifest.json"), "{}");
		writeFileSync(join(root, ".env"), "SECRET=1");
		writeFileSync(join(root, ".well-known", "security.txt"), "txt");
		expect(await staticFile(root, "GET", "/.vite/manifest.json")).toBeUndefined();
		expect(await staticFile(root, "GET", "/.env")).toBeUndefined();
		expect(await staticFile(root, "GET", "/assets/%2e%2e/.env")).toBeUndefined();
		expect(await (await staticFile(root, "GET", "/.well-known/security.txt"))?.text()).toBe("txt");
	});
});

describe("an SQS batch", () => {
	const run = (effect: Effect.Effect<string[], never, any>) =>
		Effect.runPromise(effect as Effect.Effect<string[]>);
	const logged = captureLogs(/Job Send failed, retrying/);
	const done: string[] = [];
	class Send extends Job.Class<Send>("Send")(
		{ to: Schema.String },
		{ queue: Queue.make("emails"), backoff: "1 minute" },
		({ to }) => (to === "bad" ? Effect.fail("smtp down") : Effect.sync(() => void done.push(to))),
	) {}
	const record = (id: string, to: string): SqsRecord => ({
		messageId: id,
		receiptHandle: `receipt-${id}`,
		body: JSON.stringify({ job: "Send", payload: { to }, tries: 3, backoff: [60_000] }),
		eventSourceARN: "arn:aws:sqs:us-east-1:1:emails",
		attributes: { ApproximateReceiveCount: "1" },
	});
	const fakeSqs = () => {
		const calls: string[] = [];
		return {
			calls,
			sqs: {
				remove: (receipt: string) => Effect.sync(() => void calls.push(`delete ${receipt}`)),
				hide: (receipt: string, seconds: number) =>
					Effect.sync(() => void calls.push(`hide ${receipt} ${seconds}s`)),
			},
		};
	};

	it("deletes each message as its Job finishes, and reports the failed ones", async () => {
		done.length = 0;
		const { calls, sqs } = fakeSqs();
		const batch = [record("1", "ada"), record("2", "bad"), record("3", "bob")];
		const failed = await run(consumeRecords("emails", [Send], batch, sqs));
		expect(done).toEqual(["ada", "bob"]);
		expect(calls).toEqual(["delete receipt-1", "hide receipt-2 60s", "delete receipt-3"]);
		expect(failed).toEqual(["2"]);
		expect(logged).toHaveLength(1);
	});

	it("puts back the Jobs it has no time left to start", async () => {
		done.length = 0;
		const { calls, sqs } = fakeSqs();
		// Lambda's clock: plenty of time for the first Job, then almost none.
		const left = [20_000, 3000, 2000];
		const batch = [record("1", "ada"), record("2", "bob"), record("3", "cy")];
		const failed = await run(consumeRecords("emails", [Send], batch, sqs, () => left.shift() ?? 0));
		expect(done).toEqual(["ada"]);
		expect(calls).toEqual(["delete receipt-1", "hide receipt-2 0s", "hide receipt-3 0s"]);
		expect(failed).toEqual(["2", "3"]);
	});

	it("ends a Job before Lambda would, so its message is still settled", async () => {
		const { calls, sqs } = fakeSqs();
		class Stuck extends Job.Class<Stuck>("Stuck")(
			{},
			{ queue: Queue.make("emails") },
			() => Effect.never,
		) {}
		const body = JSON.stringify({
			job: "Stuck",
			payload: {},
			tries: 3,
			backoff: [],
			timeout: 60_000,
		});
		const batch = [{ ...record("1", "x"), body }];
		// Lambda's clock: enough to start the Job, then 1.2 s, of which the last second is for settling.
		const left = [6000, 1200];
		const started = Date.now();
		const failed = await run(
			consumeRecords("emails", [Stuck], batch, sqs, () => left.shift() ?? 0),
		);
		expect(Date.now() - started).toBeLessThan(2000);
		// A failed run like any other: reported, so SQS delivers it again.
		expect(calls).toEqual([]);
		expect(failed).toEqual(["1"]);
	});
});

describe("SQS messages", () => {
	it("read their body, and one that can't be read as nothing", () => {
		const message = { _tag: "SendEmail", payload: { to: "a@b.c" } };
		expect(sqsBody({ body: JSON.stringify(message) })).toEqual(message);
		expect(sqsBody({ body: "not JSON" })).toBeUndefined();
	});

	it("read a body sent before bodies were JSON text", () => {
		const body = serialize({ _tag: "SendEmail", payload: { to: "a@b.c" } }).toString("base64");
		expect(sqsBody({ body })).toEqual({ _tag: "SendEmail", payload: { to: "a@b.c" } });
	});
});
