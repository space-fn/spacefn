// Jobs: queued Jobs and the Events that ran listeners.
import { runsPage } from "../lib/runs.ts";

export default runsPage({
	path: "/jobs",
	title: "Jobs",
	note: "Queued Jobs, and Events with the listeners they ran.",
	kinds: ["Job", "Event"],
});
