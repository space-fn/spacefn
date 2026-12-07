// POST /workspaces/:slug/plan: the plan button on /. The admin entry listens for PlanChanged
// too, so the owner gets the receipt, from the web App that runs the queue.
import { Effect, Option, Schema } from "effect";
import { Endpoint, NotFound, redirect } from "spacefn";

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
		return redirect("/");
	}),
);
