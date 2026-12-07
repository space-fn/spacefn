// Schedule: each Schedule's runs.
import { Page } from "spacefn/ui";

import { runsPage } from "../lib/runs.ts";

export default runsPage(Page, {
	path: "/schedule",
	title: "Schedule",
	note: "Each Schedule's runs and how long they took.",
	kinds: ["Schedule"],
});
