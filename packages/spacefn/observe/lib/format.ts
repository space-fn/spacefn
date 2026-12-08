// Numbers and times, short and the same on every screen.

/** `0.4 ms`, `12 ms`, `1.25 s`. */
export const ms = (value: number) =>
	value < 1
		? `${value.toFixed(2)} ms`
		: value < 1000
			? `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`
			: `${(value / 1000).toFixed(2)} s`;

/** `3s ago`, `5m ago`, `2h ago`, `4d ago`. */
export const ago = (time: number, now = Date.now()) => {
	const s = Math.max(0, Math.round((now - time) / 1000));
	if (s < 60) return `${s}s ago`;
	if (s < 3600) return `${Math.floor(s / 60)}m ago`;
	if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
	return `${Math.floor(s / 86_400)}d ago`;
};

/** `14:03:07`, in the browser's time zone. */
export const clock = (time: number) => new Date(time).toTimeString().slice(0, 8);

/** `1,234`. */
export const count = (value: number) => Math.round(value).toLocaleString("en");

/** `0.4%`. */
export const percent = (part: number, whole: number) =>
	whole === 0 ? "0%" : `${((100 * part) / whole).toFixed(part === 0 ? 0 : 1)}%`;

/** Requests a minute over `hours`. */
export const perMinute = (total: number, hours: number) => (total / (hours * 60)).toFixed(1);

/** A file size: `812 B`, `12 KiB`, `3.4 MiB`. */
export const bytes = (value: number) =>
	value < 1024
		? `${value} B`
		: value < 1024 * 1024
			? `${Math.ceil(value / 1024)} KiB`
			: `${(value / 1024 / 1024).toFixed(1)} MiB`;
