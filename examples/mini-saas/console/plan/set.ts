import { Effect, Schema } from "effect";
import { Console } from "spacefn";

import { Admin } from "#infra/app.ts";
import { Plan, Workspace } from "#modules/workspaces/models.ts";
import { setPlan } from "#modules/workspaces/workspaces.ts";

// space plan:set --workspace acme --plan pro: what the admin App's plan button does.
export default Console.command({
	description: "Move a workspace to the free or pro plan",
	app: Admin,
	args: Schema.Struct({ workspace: Schema.String, plan: Plan }),
	run: ({ workspace, plan }) =>
		Effect.gen(function* () {
			const found = yield* Workspace.query().where(Workspace.slug.eq(workspace)).firstOrFail();
			yield* setPlan(found, plan);
			yield* Effect.log(`${found.name} is on the ${plan} plan`);
		}),
});
