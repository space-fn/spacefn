/**
 * A schedule's 5-field cron as an EventBridge expression:
 * `0 9 * * 1` is `cron(0 9 ? * 2 *)`. EventBridge needs `?` in one of
 * day-of-month and day-of-week, so a cron that sets both is refused, and it
 * counts weekdays from 1 (Sunday), not 0.
 */
export const awsCron = (cron: string): string => {
	const fields = cron.trim().split(/\s+/);
	if (fields.length !== 5) throw new Error(`Cron ${JSON.stringify(cron)}: expected 5 fields`);
	let [minute, hour, dom, month, dow] = fields as [string, string, string, string, string];
	if (dow === "*" || dow === "?") dow = "?";
	else if (dom === "*" || dom === "?") {
		dom = "?";
		// Only the weekdays move, not a step's count after `/`.
		const [days, step] = dow.split("/") as [string, string | undefined];
		const moved = days.replace(/\d+/g, (n) => String((Number(n) % 7) + 1));
		dow = step === undefined ? moved : `${moved}/${step}`;
	} else
		throw new Error(
			`Cron ${JSON.stringify(cron)}: EventBridge can't run on both days of the month and of the week`,
		);
	return `cron(${minute} ${hour} ${dom} ${month} ${dow} *)`;
};
