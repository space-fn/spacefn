// The Stack: the product (web), the staff back office (admin) and Observe, on Bun.
import { App, Locale } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

import { AppUrl, AuthMail, AuthSecret } from "./auth.ts";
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
		AuthSecret,
		AppUrl,
		AuthMail,
		AppKey,
		AppPreviousKeys,
		FreeProjects,
		IssueWebhook,
		Dashboard,
	],
	lang: { default: "en", from: [Locale.query(), Locale.cookie(), Locale.header()] },
});

// Admin serves only the workspaces module's api.server.ts, so it lists only what that needs.
export const Admin = App.make("admin", {
	uses: [Main, AdminToken, AuthSecret, Emails, Dashboard],
	modules: ["workspaces"],
});

export default Stack.make("mini-saas", { platform: Node, apps: [Web, Admin, Dashboard] });
