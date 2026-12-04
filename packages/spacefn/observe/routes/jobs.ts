// Jobs: queued Jobs and the Events that ran listeners.
import { Page } from "spacefn/ui";

import { runsPage } from "../lib/runs.ts";

export default runsPage(Page, {
	path: "/jobs",
	title: "Jobs",
	note: "Queued Jobs, and Events with the listeners they ran.",
	kinds: ["Job", "Event"],
});
