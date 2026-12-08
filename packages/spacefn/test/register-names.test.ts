// Names the project declares, as codegen writes them into `.space/register.d.ts`,
// are the only ones `refreshOn` and `App.make({ modules })` take.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { App } from "../src/apps.ts";
import { planApp } from "../src/codegen/plan.ts";
import { renderRegister } from "../src/codegen/render-manifest.ts";
import * as Event from "../src/jobs/event-ns.ts";
import { Query } from "../src/ui/define.ts";
import { appConfig, stackConfig, tree } from "./codegen-fixtures.ts";

declare module "../src/ui/access.ts" {
	interface Register {
		events: "TodoAdded";
		modules: "todos";
	}
}

class TodoAdded extends Event.Class<TodoAdded>("TodoAdded")({ title: Schema.String }) {}

describe("Register names", () => {
	it("takes a declared Event tag or class in refreshOn, not a misspelt tag", () => {
		Query.make("ByTag", { success: Schema.Number, access: "anyone", refreshOn: ["TodoAdded"] });
		Query.make("ByClass", { success: Schema.Number, access: "anyone", refreshOn: [TodoAdded] });
		Query.make("Misspelt", {
			success: Schema.Number,
			access: "anyone",
			// @ts-expect-error: no Event is tagged TodoAded
			refreshOn: ["TodoAded"],
		});
	});

	it("takes a declared module in App.make, not a misspelt one", () => {
		App.make("typed-modules", { uses: [], modules: ["todos"] });
		// @ts-expect-error: modules/ has no todo folder
		App.make("typed-modules", { uses: [], modules: ["todo"] });
	});

	it("writes the project's Event tags and modules as Register unions", () => {
		const app = appConfig();
		const plan = Effect.runSync(
			planApp(
				tree({
					eventTags: ["IssueChanged", "MemberJoined"],
					codeFiles: ["modules/issues/api.ts", "modules/workspaces/events.ts", "lib/x.ts"],
				}),
				app,
				stackConfig([app]),
				"dev",
			),
		);
		expect(renderRegister([plan])).toContain(
			'events: "IssueChanged" | "MemberJoined";\n\t\tmodules: "issues" | "workspaces";',
		);
		expect(renderRegister([{ ...plan, events: [], modules: [] }])).toContain(
			"events: never;\n\t\tmodules: never;",
		);
	});
});
