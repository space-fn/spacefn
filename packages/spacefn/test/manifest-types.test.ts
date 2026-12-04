// Type-level checks, enforced by `tsc`: the generated manifest rejects wrong exports.
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { app } from "../src/app.ts";
import { database } from "../src/db/database.ts";
import { html } from "../src/html.ts";
import { middleware } from "../src/http/middleware.ts";
import { route } from "../src/http/route.ts";
import { Cron, cron } from "../src/jobs/cron.ts";
import { queue } from "../src/jobs/queue.ts";
import type { SpaceManifest } from "../src/manifest.ts";
import { page } from "../src/pages/page.ts";
import { Queue } from "../src/services/queue.ts";

const base = { name: "todo", resources: [], db: [] };
const at = { path: "/x", params: [], file: "app/routes/x.ts" } as const;

it("accepts route() and middleware() defaults", () => {
	const manifest = {
		...base,
		routes: [{ ...at, module: { default: route({ GET: Effect.succeed(1) }) } }],
		middleware: [
			{
				folder: "app/routes",
				file: "app/routes/_middleware.ts",
				module: { default: middleware((next) => next) },
			},
		],
	} as const satisfies SpaceManifest;
	expect(manifest.routes).toHaveLength(1);
});

it("rejects other defaults at compile time", () => {
	const routes = [
		// @ts-expect-error a route file must default-export route()
		{ ...at, module: { default: { GET: Effect.succeed(1) } } },
	] as const satisfies SpaceManifest["routes"];
	const chain = [
		{
			folder: "app/routes",
			file: "app/routes/_middleware.ts",
			// @ts-expect-error a _middleware.ts file must default-export middleware() or an array of them
			module: { default: (next: unknown) => next },
		},
	] as const satisfies SpaceManifest["middleware"];
	expect([routes, chain]).toHaveLength(2);
});

class MainDb extends database<MainDb, {}>()({ name: "main", migrations: [], queries: {} }) {}

it("accepts a generated database class and rejects anything else", () => {
	const db = [
		{ name: "main", driver: "d1", binding: "DB_MAIN", module: { default: MainDb } },
		// @ts-expect-error a db module must default-export its database class
		{ name: "other", driver: "d1", binding: "DB_OTHER", module: { default: {} } },
	] as const satisfies SpaceManifest["db"];
	expect(db).toHaveLength(2);
});

it("accepts page() for page files and rejects anything else", () => {
	const routes = [
		{ ...at, module: { default: page({ render: () => html`<p>hi</p>` }) } },
		// @ts-expect-error a page file must default-export page()
		{ ...at, module: { default: { render: () => html`` } } },
	] as const satisfies SpaceManifest["routes"];
	expect(routes).toHaveLength(2);
});

it("takes only queue() consumers and cron() jobs in the entry", () => {
	const Emails = Queue.make("emails");
	const Nightly = Cron.make("nightly", "0 3 * * *");
	const manifest = { ...base, routes: [], middleware: [] } as const satisfies SpaceManifest;
	const ok = app(manifest, {
		queues: [queue(Emails, { body: Schema.String, handler: () => Effect.void })],
		crons: [cron(Nightly, Effect.void)],
	});
	// @ts-expect-error a queue consumer must come from queue()
	const badQueue = app(manifest, { queues: [() => Effect.void] });
	// @ts-expect-error a cron job must come from cron()
	const badCron = app(manifest, { crons: [Effect.void] });
	expect([ok, badQueue, badCron]).toHaveLength(3);
});
