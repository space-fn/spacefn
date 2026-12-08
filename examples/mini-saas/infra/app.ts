// The Stack: the product (web), the staff back office (admin) and Observe, on Bun.
import { App, Locale } from "spacefn";
import { Bun } from "spacefn/bun";
import { Stack } from "spacefn/infra";

import { AppUrl, AuthMail } from "./auth.ts";
import { Main } from "./db.ts";
import { AdminToken, AppKey, AppPreviousKeys, FreeProjects, IssueWebhook } from "./env.ts";
import { Dashboard } from "./observe.ts";
import { Emails, Work } from "./queue.ts";
import { Attachments } from "./storage.ts";

export const Web = App.make("web", {
	uses: [
		Main,
		Emails,
		Work,
		Attachments,
		AppUrl,
		AuthMail,
		AppKey,
		AppPreviousKeys,
		FreeProjects,
		IssueWebhook,
		Dashboard,
	],
	locale: { default: "en", from: [Locale.query(), Locale.cookie(), Locale.header()] },
});

// Admin serves only the workspaces module's api.server.ts, so it lists only what that needs.
export const Admin = App.make("admin", {
	uses: [Main, AdminToken, Emails, Dashboard],
	modules: ["workspaces"],
});

export default Stack.make("mini-saas", { platform: Bun, apps: [Web, Admin, Dashboard] });
