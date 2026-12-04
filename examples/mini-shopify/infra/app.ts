// The app's Stack: the shops App and Observe on the Node Platform, Docker containers built by configs/Dockerfile.
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

import { AppUrl, AuthMail, AuthSecret } from "./auth.ts";
import { Platform, Shop } from "./db.ts";
import {
	AdminEmail,
	AppKey,
	AppPreviousKeys,
	TursoApiToken,
	TursoGroup,
	TursoGroupToken,
	TursoOrg,
} from "./env.ts";
import { Dashboard } from "./observe.ts";
import { Emails } from "./queue.ts";

export const Shops = App.make("shops", {
	uses: [
		TursoOrg,
		TursoApiToken,
		TursoGroup,
		TursoGroupToken,
		AdminEmail,
		Platform,
		Shop,
		Emails,
		AuthSecret,
		AppUrl,
		AuthMail,
		AppKey,
		AppPreviousKeys,
		Dashboard,
	],
});

export default Stack.make("mini-shopify", { platform: Node, apps: [Shops, Dashboard] });
