// The app's Stack: one App on the Node Platform, a Docker container built by configs/Dockerfile.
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
	],
});

export default Stack.make("mini-shopify", { platform: Node, apps: [Shops] });
