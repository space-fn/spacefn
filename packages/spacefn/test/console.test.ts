import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { App, Console, Env } from "../src/index.ts";
import { describeConsoleCommand } from "../src/runtime.ts";

const Token = Env.string("TOKEN");
const Admin = App.make("admin", { uses: [Token] });
const Bare = App.make("bare", { uses: [] });

describe("Console.command", () => {
	it("describes its flags from the args struct", () => {
		const command = Console.command({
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
		const ok = Console.command({ app: Admin, run: () => Effect.asVoid(Token) });
		// @ts-expect-error Bare's uses leaves out TOKEN
		const missing = Console.command({ app: Bare, run: () => Effect.asVoid(Token) });
		expect(describeConsoleCommand(ok)?.app).toBe("admin");
		expect(missing).toBeDefined();
	});
});
