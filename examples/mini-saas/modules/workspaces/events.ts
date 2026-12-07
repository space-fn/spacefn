import { Event, Model } from "spacefn";

import { User } from "#modules/users/models.ts";

import { Plan, Workspace } from "./models.ts";

/** A user joined a workspace, from an invite. The members list refreshes on it. */
export class MemberJoined extends Event.Class<MemberJoined>("MemberJoined")({
	workspace: Model.ref(Workspace),
	user: Model.ref(User),
}) {}

/** A workspace moved to another plan. */
export class PlanChanged extends Event.Class<PlanChanged>("PlanChanged")({
	workspace: Model.ref(Workspace),
	plan: Plan,
}) {}
