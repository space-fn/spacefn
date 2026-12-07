/**
 * A schedule's 5-field cron as an EventBridge expression:
 * `0 9 * * 1` is `cron(0 9 ? * 2 *)`. EventBridge needs `?` in one of
 * day-of-month and day-of-week, so a cron that sets both is refused, and it
 * counts weekdays from 1 (Sunday), not 0.
 */
/** One part of the day-of-week field (`1`, `1-5`, `1/2`), counted from 1 for Sunday. */
const awsWeekdays = (part: string): string => {
	// Only the weekdays move, not a step's count after `/`.
	const [days, step] = part.split("/") as [string, string | undefined];
	const range = /^(\d)-7$/.exec(days);
	if (range) {
		// Up to cron's second Sunday (7): moved, it would wrap (`5-7` as `6-1`), so list the days.
		const listed = new Set<number>();
		for (let day = Number(range[1]); day <= 7; day += Number(step ?? 1) || 1)
			listed.add((day % 7) + 1);
		return [...listed].sort((a, b) => a - b).join(",");
	}
	const moved = days.replace(/\d+/g, (n) => String((Number(n) % 7) + 1));
	return step === undefined ? moved : `${moved}/${step}`;
};

export const awsCron = (cron: string): string => {
	const fields = cron.trim().split(/\s+/);
	if (fields.length !== 5) throw new Error(`Cron ${JSON.stringify(cron)}: expected 5 fields`);
	let [minute, hour, dom, month, dow] = fields as [string, string, string, string, string];
	if (dow === "*" || dow === "?") dow = "?";
	else if (dom === "*" || dom === "?") {
		dom = "?";
		dow = dow.split(",").map(awsWeekdays).join(",");
	} else
		throw new Error(
			`Cron ${JSON.stringify(cron)}: EventBridge can't run on both days of the month and of the week`,
		);
	return `cron(${minute} ${hour} ${dom} ${month} ${dow} *)`;
};
