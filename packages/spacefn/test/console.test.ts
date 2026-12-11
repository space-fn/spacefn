import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { App } from "../src/apps.ts";
import { Console, Env } from "../src/index.ts";
import { describeConsoleCommand, runConsoleCommand } from "../src/runtime.ts";
import { memoryPlatform } from "../src/testing/platform.ts";
import { captureLogs } from "./logs.ts";

const Token = Env.string("TOKEN");
const Admin = App.make("admin", { uses: [Token] });
const Bare = App.make("bare", { uses: [] });

describe("Console.make", () => {
	it("describes its flags from the args struct", () => {
		const command = Console.make({
			description: "Sums the day",
			args: Schema.Struct({
				dryRun: Schema.Boolean,
				limit: Schema.optional(Schema.Number),
				since: Schema.String.annotate({ description: "A date" }),
			}),
			run: () => Effect.void,
		});
		expect(describeConsoleCommand(command)).toEqual({
			description: "Sums the day",
			app: undefined,
			flags: [
				{
					field: "dryRun",
					name: "dry-run",
					type: "boolean",
					optional: false,
					description: undefined,
				},
				{ field: "limit", name: "limit", type: "number", optional: true, description: undefined },
				{ field: "since", name: "since", type: "string", optional: false, description: "A date" },
			],
		});
		expect(describeConsoleCommand({ run: () => Effect.void })).toBeUndefined();
	});

	it("needs the App's uses to list what run needs", () => {
		const ok = Console.make({ app: Admin, run: () => Effect.asVoid(Token) });
		// @ts-expect-error Bare's uses leaves out TOKEN
		const missing = Console.make({ app: Bare, run: () => Effect.asVoid(Token) });
		expect(describeConsoleCommand(ok)?.app).toBe("admin");
		expect(missing).toBeDefined();
	});
});

describe("runConsoleCommand", () => {
	const lines = captureLogs(/"Command failed"/);
	const failing = Console.make({ run: () => Effect.die(new Error("ledger locked")) });
	const entry = (dev: boolean) =>
		App.entry({
			name: "app",
			routes: [],
			middleware: [],
			resources: [],
			db: [],
			dev,
			capabilities: memoryPlatform,
		});

	it("logs a deployed command's failure as a JSON error line", async () => {
		const exit = await runConsoleCommand(failing, entry(false), {});
		expect(exit.ok).toBe(false);
		expect(lines).toHaveLength(1);
		const log = JSON.parse(lines[0]!) as Record<string, string>;
		expect(log).toMatchObject({ level: "error", message: "Command failed" });
		expect(log.cause).toContain("ledger locked");
	});

	it("leaves it to the CLI's message in space dev", async () => {
		await runConsoleCommand(failing, entry(true), {});
		expect(lines).toEqual([]);
	});
});
