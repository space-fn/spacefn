import { Effect, Redacted } from "effect";
import { Env } from "spacefn";
import { INFRA } from "spacefn/internal/runtime";
import { describe, expect, it } from "vitest";

import { unreadable, variables } from "../../src/infra/variables.ts";

const environment = {
	GREETING: "hi",
	API_KEY: "k",
	DB_MAIN_URL: "libsql://x",
	DB_MAIN_AUTH_TOKEN: "t",
	HOME: "/home/me",
};

describe("variables", () => {
	it("passes an App's set Env variables on, secrets redacted", () => {
		const env = [Env.string("GREETING"), Env.secret("API_KEY"), Env.string("UNSET")];
		const values = variables(
			env.map((variable) => variable[INFRA]),
			environment,
		);
		expect(Object.keys(values).sort()).toEqual(["API_KEY", "GREETING"]);
		expect(values.GREETING).toBe("hi");
		expect(Redacted.isRedacted(values.API_KEY)).toBe(true);
	});

	it("names the variables an App can't start without, and why", async () => {
		const found = await Effect.runPromise(
			unreadable(
				[
					Env.string("GREETING"),
					Env.secret("UNSET_KEY"),
					Env.string("WITH_DEFAULT", { default: "x" }),
					Env.string("MAYBE", { optional: true }),
					Env.int("HOME"),
				].map((variable) => ({ name: variable[INFRA].name, config: variable.config })),
				environment,
			),
		);
		expect(found.map(({ name }) => name)).toEqual(["UNSET_KEY", "HOME"]);
		expect(found[0]?.reason).toContain("UNSET_KEY");
	});

	it("passes the listed variables on, as plain values or secrets", () => {
		const values = variables(
			{ DB_MAIN_URL: "plain", DB_MAIN_AUTH_TOKEN: "secret", OTEL_EXPORTER_OTLP_ENDPOINT: "plain" },
			environment,
		);
		expect(Object.keys(values).sort()).toEqual(["DB_MAIN_AUTH_TOKEN", "DB_MAIN_URL"]);
		expect(values.DB_MAIN_URL).toBe("libsql://x");
		expect(Redacted.isRedacted(values.DB_MAIN_AUTH_TOKEN)).toBe(true);
	});
});
