// space db:seed: Ada owns the acme workspace, Grace is in it, and WEB has three issues.
// Both sign in with "correct horse battery". The seed gets the database and the App's env
// variables, but no queue or signed-in user, so it writes Models rather than calling the modules.
import { Effect } from "effect";
import { Password } from "spacefn";

import { Issue, Project } from "#modules/issues/models.ts";
import { User } from "#modules/users/models.ts";
import { Member, Workspace } from "#modules/workspaces/models.ts";

const issues = [
	{ title: "Dark mode", priority: 1, dueOn: null },
	{ title: "Fix the 50% discount", priority: 3, dueOn: null },
	{ title: "New logo", priority: 0, dueOn: "2027-01-31" },
] as const;

export default Effect.gen(function* () {
	const password = yield* Password.hash("correct horse battery");
	const person = (name: string) =>
		User.create({
			name,
			email: `${name.toLowerCase()}@example.com`,
			password,
			email_verified_at: Date.now(),
		});
	const ada = yield* person("Ada");
	const grace = yield* person("Grace");
	const acme = yield* Workspace.create({ slug: "acme", name: "Acme", plan: "free" });
	yield* Member.create({ workspaceId: acme.id, userId: ada.id, role: "owner" });
	yield* Member.create({ workspaceId: acme.id, userId: grace.id, role: "member" });
	const web = yield* Project.create({
		workspaceId: acme.id,
		key: "WEB",
		name: "Website",
		nextNumber: issues.length + 1,
	});
	yield* Effect.forEach(issues, (issue, i) =>
		Issue.create({
			...issue,
			projectId: web.id,
			number: i + 1,
			body: "",
			status: "todo",
			assigneeId: null,
		}),
	);
});
