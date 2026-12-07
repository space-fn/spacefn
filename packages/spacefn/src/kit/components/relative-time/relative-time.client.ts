import { relativeLabel } from "./relative.ts";

/** Brings each relative time on the page up to date. */
export const refreshRelativeTimes = (): void => {
	const now = Date.now();
	for (const el of document.querySelectorAll<HTMLTimeElement>("time.ui-relative-time")) {
		const at = Date.parse(el.dateTime);
		if (Number.isNaN(at)) continue;
		const label = relativeLabel(at, now, el.lang || undefined);
		if (el.textContent !== label) el.textContent = label;
	}
};
