// Type-level checks, enforced by `tsrs`: the generated manifest rejects wrong exports.
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { app } from "../src/app.ts";
import { App, type RequirementsOf } from "../src/apps.ts";
import { database } from "../src/db/database.ts";
import { middleware } from "../src/http/middleware.ts";
import { Endpoint } from "../src/http/route.ts";
import { Class as JobClass } from "../src/jobs/job.ts";
import { Schedule } from "../src/jobs/schedule.ts";
import type { SpaceManifest } from "../src/manifest.ts";
import { Queue } from "../src/services/queue.ts";

const base = { name: "todo", resources: [], db: [] };
const at = { path: "/x", params: [], file: "app/routes/x.ts" } as const;

it("accepts Endpoint and middleware() defaults", () => {
	const get = Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed(1));
	const post = Endpoint.post({ access: "anyone" }).handle(() => Effect.succeed(2));
	const manifest = {
		...base,
		routes: [
			{ ...at, module: { default: get } },
			{ ...at, module: { default: [get, post] } },
		],
		middleware: [
			{
				folder: "app/routes",
				file: "app/routes/_middleware.ts",
				module: { default: middleware((next) => next) },
			},
		],
	} as const satisfies SpaceManifest;
	expect(manifest.routes).toHaveLength(2);
});

it("rejects other defaults at compile time", () => {
	const routes = [
		// @ts-expect-error a route file must default-export an Endpoint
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

const Emails = Queue.make("emails");
const Other = Queue.make("other");

class SendEmail extends JobClass<SendEmail>("SendEmail")(
	{ to: Schema.String },
	{ queue: Emails },
	() => Effect.void,
) {}

const entry = app({ ...base, routes: [], middleware: [] } as const satisfies SpaceManifest, {
	jobs: [SendEmail],
	schedule: [Schedule.daily().run(Effect.void)],
});

declare module "../src/apps.ts" {
	interface AppRequirements {
		"types-jobs": RequirementsOf<{ default: typeof entry }>;
	}
}

it("takes only Jobs and scheduled tasks in the entry", () => {
	const manifest = { ...base, routes: [], middleware: [] } as const satisfies SpaceManifest;
	// @ts-expect-error jobs must be Job classes
	const badJob = app(manifest, { jobs: [() => Effect.void] });
	// @ts-expect-error a scheduled task must come from Schedule
	const badSchedule = app(manifest, { schedule: [Effect.void] });
	expect([entry, badJob, badSchedule]).toHaveLength(3);
});

it("fails App.make when the queue of a Job isn't in uses", () => {
	const ok = App.make("types-jobs", { uses: [Emails] });
	// @ts-expect-error the App runs SendEmail, so it uses queue "emails"
	const missing = App.make("types-jobs", { uses: [Other] });
	expect([ok, missing]).toHaveLength(2);
});
