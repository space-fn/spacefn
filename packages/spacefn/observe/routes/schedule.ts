// Schedule: each Schedule's runs.
import { runsPage } from "../lib/runs.ts";

export default runsPage({
	path: "/schedule",
	title: "Schedule",
	note: "Each Schedule's runs and how long they took.",
	kinds: ["Schedule"],
});
