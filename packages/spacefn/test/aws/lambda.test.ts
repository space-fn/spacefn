import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "node:v8";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { app, clientAddress, Endpoint, resources, type SpaceManifest } from "spacefn";

import {
	type FunctionUrlEvent,
	lambda,
	platform,
	sqsBody,
	staticFile,
	toRequest,
	toResult,
} from "../../src/aws/lambda.ts";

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

	it("leave the rest to the app, paths outside the build included", async () => {
		expect(await staticFile(root, "POST", "/robots.txt")).toBeUndefined();
		expect(await staticFile(root, "GET", "/missing.txt")).toBeUndefined();
		expect(await staticFile(root, "GET", "/assets")).toBeUndefined();
		expect(await staticFile(root, "GET", "/%2e%2e/%2e%2e/etc/passwd")).toBeUndefined();
		expect(await staticFile(root, "GET", "/%E0%A4%A")).toBeUndefined();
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

describe("SQS messages", () => {
	it("read their body, and one that can't be read as nothing", () => {
		const body = serialize({ _tag: "SendEmail", payload: { to: "a@b.c" } }).toString("base64");
		expect(sqsBody({ body })).toEqual({ _tag: "SendEmail", payload: { to: "a@b.c" } });
		expect(sqsBody({ body: "not v8" })).toBeUndefined();
	});
});
