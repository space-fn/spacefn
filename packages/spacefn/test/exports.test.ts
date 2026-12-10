import { describe, expect, it } from "@effect/vitest";

import * as datastar from "../src/datastar.ts";
import * as spacefn from "../src/index.ts";
import * as libsqlEntry from "../src/libsql.ts";
import * as postgresEntry from "../src/postgres.ts";
import * as runtime from "../src/runtime.ts";
import * as testing from "../src/testing/index.ts";
import * as ui from "../src/ui.ts";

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
			"Role",
		] as const)
			expect(spacefn[name], name).toBeDefined();
	});

	it("gives app code HTML", () => {
		for (const name of ["html", "raw", "once"] as const) expect(spacefn[name], name).toBeDefined();
	});

	it("gives Datastar Endpoints their own entry", () => {
		for (const name of ["html", "raw", "js", "Datastar", "redirect"] as const)
			expect(datastar[name], name).toBeDefined();
		for (const name of ["js", "Datastar"]) expect(spacefn, name).not.toHaveProperty(name);
	});

	it("gives pages Page, Query, Command and their errors from spacefn/ui", () => {
		for (const name of [
			"Page",
			"Form",
			"Query",
			"Command",
			"FieldErrors",
			"BadRequest",
			"Conflict",
			"Forbidden",
			"NotFound",
			"PayloadTooLarge",
			"ServiceUnavailable",
			"TooManyRequests",
			"Unauthorized",
			"UnsupportedMediaType",
			"Role",
		] as const)
			expect(ui[name], name).toBeDefined();
	});

	it("keeps internals out of spacefn and spacefn/ui", () => {
		for (const name of [
			"mailerBinding",
			"bucketBinding",
			"databases",
			"MAX_ITERATIONS",
			"RECOMMENDED_ITERATIONS",
			"MAX_PASSWORD_LENGTH",
			"MIN_PASSWORD_LENGTH",
			"RateLimiter",
			"runEnvelope",
			"JobDispatcher",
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
