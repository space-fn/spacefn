import { readFileSync } from "node:fs";

import { describe, expect, it } from "@effect/vitest";

import * as datastar from "../src/datastar.ts";
import * as errors from "../src/errors.ts";
import * as html from "../src/html.ts";
import * as spacefn from "../src/index.ts";
import * as libsqlEntry from "../src/libsql.ts";
import * as postgresEntry from "../src/postgres.ts";
import * as runtime from "../src/runtime.ts";
import * as testing from "../src/testing/index.ts";
import * as ui from "../src/ui.ts";

/** Names in two public paths for now: each is settled by a step of the API consistency plan. */
const KNOWN_OVERLAPS = new Set(["Event", "Notification", "errorPage"]);

/** Entries the test loads to compare: the ones that run in Node without a platform. */
const LOADABLE = [
	".",
	"./datastar",
	"./html",
	"./errors",
	"./ui",
	"./kit",
	"./kit/html",
	"./testing",
	"./assets",
	"./platform",
	"./libsql",
	"./postgres",
	"./observe",
	"./vite",
	"./cloudflare",
];

const exportMap = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
	.exports as Record<string, string>;

describe("public exports", () => {
	it("gives app code the HTTP API", () => {
		for (const name of [
			"Endpoint",
			"Api",
			"Auth",
			"authenticated",
			"middleware",
			"csrf",
			"Input",
			"Upload",
			"redirect",
			"Policy",
		] as const)
			expect(spacefn[name], name).toBeDefined();
	});

	it("gives HTML its own entry", () => {
		for (const name of ["html", "raw", "once", "escapeHtml", "js"] as const)
			expect(html[name], name).toBeDefined();
		for (const name of ["html", "raw", "once", "js"])
			expect(spacefn, name).not.toHaveProperty(name);
	});

	it("gives HTTP errors their own entry", () => {
		for (const name of [
			"BadRequest",
			"Conflict",
			"Forbidden",
			"NotFound",
			"PayloadTooLarge",
			"ServiceUnavailable",
			"TooManyRequests",
			"Unauthorized",
			"UnsupportedMediaType",
			"httpStatus",
			"isHttpError",
		] as const)
			expect(errors[name], name).toBeDefined();
		for (const name of ["NotFound", "Unauthorized"]) {
			expect(spacefn, name).not.toHaveProperty(name);
			expect(ui, name).not.toHaveProperty(name);
		}
	});

	it("gives Datastar Endpoints their own entry", () => {
		expect(datastar.Datastar).toBeDefined();
		for (const name of ["html", "redirect"]) expect(datastar, name).not.toHaveProperty(name);
		expect(spacefn).not.toHaveProperty("Datastar");
	});

	it("gives pages Page, Query, Command, Role and translations from spacefn/ui", () => {
		for (const name of [
			"Page",
			"Form",
			"Query",
			"Command",
			"FieldErrors",
			"Paginated",
			"Role",
			"Channel",
			"Locale",
			"Translation",
		] as const)
			expect(ui[name], name).toBeDefined();
	});

	it("exports no name from two public paths", async () => {
		const owners = new Map<string, string[]>();
		for (const key of LOADABLE) {
			const entry: Record<string, unknown> = await import(`../${exportMap[key]}`);
			for (const name of Object.keys(entry)) owners.set(name, [...(owners.get(name) ?? []), key]);
		}
		const shared = [...owners].filter(
			([name, keys]) => keys.length > 1 && !KNOWN_OVERLAPS.has(name),
		);
		expect(shared).toEqual([]);
	});

	it("keeps internals out of spacefn and spacefn/ui", () => {
		for (const name of [
			"mailerBinding",
			"Mailer",
			"MailDriver",
			"MailOutbox",
			"bucketBinding",
			"databases",
			"MAX_ITERATIONS",
			"RECOMMENDED_ITERATIONS",
			"MAX_PASSWORD_LENGTH",
			"MIN_PASSWORD_LENGTH",
			"RateLimitStore",
			"runEnvelope",
			"JobDispatcher",
			"SpaceError",
		])
			expect(spacefn, name).not.toHaveProperty(name);
		for (const name of ["pageView", "apiClient", "RPC_PATH", "translationLayer"])
			expect(ui, name).not.toHaveProperty(name);
	});

	it("gives auth through the Auth Capability only", () => {
		for (const name of ["sessionAuth", "hashSessionToken", "CurrentUser"])
			expect(spacefn, name).not.toHaveProperty(name);
	});

	it("gives targets and generated code the HTTP and database runtime", () => {
		for (const name of [
			"httpLayer",
			"database",
			"transactional",
			"libsqlFromConfig",
			"applyMigrations",
			"formatSpaceError",
		] as const)
			expect(runtime[name], name).toBeTypeOf("function");
	});

	it("gives app code libSQL over HTTP, for databases it opens itself", () => {
		expect(libsqlEntry.libsql).toBeTypeOf("function");
	});

	it("gives app code Postgres and pglite, for databases it opens itself", () => {
		expect(postgresEntry.postgres).toBeTypeOf("function");
		expect(postgresEntry.pglite).toBeTypeOf("function");
	});

	it("gives tests an App in memory", () => {
		expect(testing.testApp).toBeTypeOf("function");
		expect(testing.memoryPlatform).toBeTypeOf("function");
	});
});
