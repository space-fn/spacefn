import { describe, expect, it } from "@effect/vitest";
import { RenamePolicy } from "alchemy/Rename";
import { Effect, Option } from "effect";
import { Env } from "spacefn";
import { App } from "spacefn/cloudflare";
import { Observe } from "spacefn/observe";

import { ownOf, runningApps } from "../../src/infra/stack.ts";

/** The id a resource is made under, and the former ids it claims. */
const made = (own: ReturnType<typeof ownOf>, id: string) =>
	own(id, (logical) =>
		Effect.map(Effect.serviceOption(RenamePolicy), (former) => ({
			logical,
			former: Option.getOrUndefined(former),
		})),
	);

describe("own", () => {
	it.effect("names a resource after its App, and claims the bare id in a Stack of one", () =>
		Effect.gen(function* () {
			expect(yield* made(ownOf("web", true), "Worker")).toEqual({
				logical: "web-Worker",
				former: ["Worker"],
			});
			// Several Apps, or Observe: no App had the bare id.
			expect(yield* made(ownOf("web", false), "Worker")).toEqual({
				logical: "web-Worker",
				former: undefined,
			});
		}),
	);
});

describe("runningApps", () => {
	const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
	const Web = App.make("web", { uses: [Dashboard] });
	const Admin = App.make("admin", { uses: [] });
	const apps = [Web, Admin, Dashboard];

	it("runs every App, or the one space dev --app names with the Observe it reports to", () => {
		expect(runningApps(apps, undefined)).toEqual(apps);
		expect(runningApps(apps, "web")).toEqual([Web, Dashboard]);
		expect(runningApps(apps, "admin")).toEqual([Admin]);
	});
});
