import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { app, clientAddress, Endpoint, resources, type SpaceManifest } from "spacefn";

import {
	type FunctionUrlEvent,
	lambda,
	platform,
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
});
