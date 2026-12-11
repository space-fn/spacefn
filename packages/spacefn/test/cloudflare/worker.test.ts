import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { app, Endpoint, Env, Job, Queue, resources, Schedule, type SpaceManifest } from "spacefn";
import { KvService as Kv } from "spacefn/internal/runtime";

import { FORWARD_HEADER, forward } from "../../src/cloudflare/forward.ts";
import { platform, worker } from "../../src/cloudflare/worker.ts";
import { captureLogs, REQUEST_LOG } from "../logs.ts";
import { fakeContext, fakeKv, fakeMessage, fakeQueue } from "./fakes.ts";

const logged = captureLogs(
	REQUEST_LOG,
	/Job SendEmail failed, retrying[^]*smtp down/,
	/QUEUE_NO_CONSUMER.*"other"/,
	/The schedule's 0 3 \* \* \* at .* was delivered again/,
);

const Greeting = Env.string("GREETING");
const Emails = Queue.make("emails");

class SendEmail extends Job.Class<SendEmail>("SendEmail")(
	{ to: Schema.String },
	{ queue: Emails, backoff: "1 minute" },
	({ to }) =>
		Effect.gen(function* () {
			if (to === "bad") return yield* Effect.fail("smtp down");
			yield* (yield* Kv).set("last", `mailed ${to}`);
		}),
) {}

const at = (path: `/${string}`) => ({ path, params: [], file: `app/routes${path}.ts` }) as const;

/** What a Durable Object answers an upgrade with; a 101 can't be made outside workerd. */
const roomAnswer = new Response("room", { status: 202, headers: { "x-room": "1" } });

const manifest = {
	name: "todo",
	routes: [
		{
			...at("/hello"),
			module: {
				default: [
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							const greeting = yield* Greeting;
							const last = yield* (yield* Kv).get("last");
							return { greeting, last: Option.getOrNull(last) };
						}),
					),
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							yield* SendEmail.dispatch({ to: "ada" }, { delay: "90 seconds" });
							return { queued: true };
						}),
					),
				],
			},
		},
		{
			...at("/room"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.succeed(forward(roomAnswer)),
				),
			},
		},
	],
	middleware: [],
	resources: [Greeting, Emails],
	db: [],
} as const satisfies SpaceManifest;

const entryOf = (options: Parameters<typeof app>[1]) => app(manifest, options);

const setup = (vars: Record<string, string> = { GREETING: "hi" }) => {
	const { kv, values } = fakeKv();
	const { queue: emails, sent } = fakeQueue();
	const env = { ...vars, KV: kv, QUEUE_EMAILS: emails };
	// As the scaffolded app/entry.ts runs it, without telemetry.
	const entry = app(manifest, {
		services: [platform(manifest), resources(manifest)],
		jobs: [SendEmail],
		schedule: [
			Schedule.dailyAt("03:00").run(Kv.set("last", "nightly ran")),
			Schedule.weeklyOn("monday", "08:00").run(Kv.set("last", "weekly ran")),
		],
	});
	return { app: worker(entry), env, values, sent };
};

const get = async (app: ExportedHandler<any>, env: object, init?: RequestInit) => {
	const { ctx, settle } = fakeContext();
	const response = await app.fetch!(new Request("https://app.test/hello", init) as any, env, ctx);
	await settle();
	return response as unknown as Response;
};

describe("worker", () => {
	it("serves routes with Worker vars as config and bindings as services", async () => {
		const { app, env, sent } = setup();
		expect(await (await get(app, env)).json()).toEqual({ greeting: "hi", last: null });
		expect(await (await get(app, env, { method: "POST" })).json()).toEqual({ queued: true });
		expect(sent).toEqual([
			{
				body: {
					job: "SendEmail",
					payload: { to: "ada" },
					tries: 3,
					backoff: [60_000],
					timeout: 60_000,
				},
				options: { delaySeconds: 90 },
			},
		]);
	});

	it("answers an Endpoint's forwarded response as it is, such as a Durable Object's upgrade", async () => {
		const { app, env } = setup();
		const { ctx, settle } = fakeContext();
		const response = await app.fetch!(new Request("https://app.test/room") as any, env, ctx);
		await settle();
		expect(response).toBe(roomAnswer);
		expect(response.headers.get(FORWARD_HEADER)).toBeNull();
	});

	it("logs a request as one line of JSON, unless the entry turns the request log off", async () => {
		const { app, env } = setup();
		await get(app, env);
		expect(logged).toHaveLength(1);
		expect(JSON.parse(logged[0]!)).toMatchObject({
			message: "Sent HTTP response",
			level: "info",
			annotations: { "http.method": "GET", "http.url": "/hello", "http.status": 200 },
		});
		const quiet = worker(
			entryOf({ services: [platform(manifest), resources(manifest)], requestLog: false }),
		);
		await get(quiet, env);
		expect(logged).toHaveLength(1);
	});

	it("leaves the health check out of the request log", async () => {
		const { app, env } = setup();
		const { ctx, settle } = fakeContext();
		const response = await app.fetch!(new Request("https://app.test/up") as any, env, ctx);
		await settle();
		expect((response as unknown as Response).status).toBe(200);
		expect(logged).toHaveLength(0);
	});

	it("refuses a cross-site post unless the entry turns the check off", async () => {
		const { app, env } = setup();
		const evil = { method: "POST", headers: { origin: "https://evil.test" } };
		expect((await get(app, env, evil)).status).toBe(403);
		const open = worker(
			entryOf({ services: [platform(manifest), resources(manifest)], csrf: false }),
		);
		expect((await get(open, env, evil)).status).toBe(200);
	});

	it("runs each queued Job, through the queue's deployed name", async () => {
		const { app, env, values } = setup();
		const envelope = (to: string) => ({
			job: "SendEmail",
			payload: { to },
			tries: 3,
			backoff: [60_000],
		});
		const ok = fakeMessage("1", envelope("ada"));
		const bad = fakeMessage("2", envelope("bad"));
		const { ctx, settle } = fakeContext();
		await app.queue!(
			{ queue: "todo-prod-emails", messages: [ok.message, bad.message] } as any,
			{ ...env, SPACE_QUEUE_PREFIX: "todo-prod-" },
			ctx,
		);
		await settle();
		expect(values.get("last")?.value).toBe("mailed ada");
		expect([ok.settled, bad.settled]).toEqual([["ack"], ["retry 60s"]]);
		expect(logged).toEqual([expect.stringContaining("Job SendEmail failed, retrying")]);
	});

	it("rejects a batch for a queue no Job runs on, so it is redelivered", async () => {
		const { app, env } = setup();
		const { ctx } = fakeContext();
		await expect(app.queue!({ queue: "other", messages: [] } as any, env, ctx)).rejects.toThrow(
			/No Job of this App runs on queue "other"/,
		);
		expect(logged).toEqual([expect.stringContaining("in the jobs of the entry.ts")]);
	});

	it("runs the scheduled tasks whose cron fired", async () => {
		const { app, env, values } = setup();
		const { ctx } = fakeContext();
		await app.scheduled!({ cron: "*/5 * * * *", scheduledTime: 0, noRetry() {} }, env, ctx);
		expect(values.has("last")).toBe(false);
		await app.scheduled!({ cron: "0 3 * * *", scheduledTime: 0, noRetry() {} }, env, ctx);
		expect(values.get("last")?.value).toBe("nightly ran");
	});

	it("runs a trigger that Cloudflare delivers twice once", async () => {
		const { app, env, values } = setup();
		const counts = new Map<string, number>();
		const limiter = {
			idFromName: (name: string) => name,
			get: (name: string) => ({
				fetch: async () => {
					counts.set(name, (counts.get(name) ?? 0) + 1);
					return Response.json({ count: counts.get(name), resetAt: 0 });
				},
			}),
		};
		const fire = async (scheduledTime: number) => {
			const { ctx } = fakeContext();
			const trigger = { cron: "0 3 * * *", scheduledTime, noRetry() {} };
			await app.scheduled!(trigger, { ...env, SPACE_RATE_LIMITER: limiter }, ctx);
		};
		const day = 24 * 60 * 60_000;
		await fire(day);
		expect(values.get("last")?.value).toBe("nightly ran");
		values.delete("last");
		await fire(day);
		expect(values.has("last")).toBe(false);
		await fire(2 * day);
		expect(values.get("last")?.value).toBe("nightly ran");
		expect(logged).toEqual([expect.stringContaining("was delivered again")]);
	});

	it("runs a weekly task on its trigger, which names the day", async () => {
		const { app, env, values } = setup();
		const { ctx } = fakeContext();
		// What the Stack deploys for `0 8 * * 1`: to Cloudflare 1 is Sunday.
		await app.scheduled!({ cron: "0 8 * * MON", scheduledTime: 0, noRetry() {} }, env, ctx);
		expect(values.get("last")?.value).toBe("weekly ran");
	});

	it("adds the entry's other Worker handlers beside spacefn's", () => {
		const email = () => undefined;
		const handler = worker(app(manifest, { cloudflare: { handlers: { email } } }));
		expect(handler.email).toBe(email);
		expect(typeof handler.fetch).toBe("function");
	});

	it("answers 500 when the app can't start, and says why in the log", async () => {
		const { app, env } = setup({});
		const errors: unknown[] = [];
		const original = console.error;
		console.error = (...args: unknown[]) => void errors.push(args.join(" "));
		try {
			const response = await get(app, env);
			expect(response.status).toBe(500);
			expect(response.headers.get("x-content-type-options")).toBe("nosniff");
			expect(response.headers.get("strict-transport-security")).toContain("max-age");
		} finally {
			console.error = original;
		}
		expect(String(errors[0])).toContain("GREETING");
	});

	it("builds the app again on the next event after a start that failed", async () => {
		const { app, env } = setup({});
		const original = console.error;
		console.error = () => {};
		try {
			expect((await get(app, env)).status).toBe(500);
		} finally {
			console.error = original;
		}
		// The same isolate, once what it lacked is there (a binding that answers again, say).
		(env as Record<string, unknown>).GREETING = "hi";
		expect((await get(app, env)).status).toBe(200);
	});
});
