// POST /admin/workspaces/:slug/plan: the plan button on /admin. The entry listens for
// PlanChanged, so the owner gets the receipt.
import { Effect, Option, Schema } from "effect";
import { Endpoint, redirect } from "spacefn";
import { NotFound } from "spacefn/errors";

import { Plan, Workspace } from "#modules/workspaces/models.ts";
import { setPlan } from "#modules/workspaces/workspaces.ts";

export default Endpoint.post({
	access: "anyone",
	params: { slug: Schema.String },
	body: Schema.Struct({ plan: Plan }),
}).handle(({ params, body }) =>
	Effect.gen(function* () {
		const workspace = yield* Workspace.query().where(Workspace.slug.eq(params.slug)).first();
		if (Option.isNone(workspace))
			return yield* new NotFound({ message: `No workspace at ${params.slug}` });
		yield* setPlan(workspace.value, body.plan);
		return redirect("/admin");
	}),
);
