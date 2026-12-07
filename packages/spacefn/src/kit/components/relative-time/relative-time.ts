import { el, type Node } from "../../core/node.ts";
import { kitLocale, pageLocale } from "../../lang.ts";
import { fullLabel, relativeLabel } from "./relative.ts";

export interface RelativeTimeOptions {
	/** The moment: a `Date`, epoch milliseconds or an ISO string. */
	readonly date: Date | number | string;
	/** What it's counted from, now by default; give it to draw the same text every time. */
	readonly now?: Date | number;
	/** Whose words it uses, `en-US` by default. */
	readonly locale?: string;
}

const time = (d: Date | number | string) =>
	d instanceof Date ? d.getTime() : new Date(d).getTime();

/**
 * When something happened, as people say it: `3 hours ago`, `yesterday`,
 * `in 2 days`, with the full date on hover. The Kit's script, on a Page or
 * from `defineUi()`, keeps it current each minute.
 */
export const relativeTimeNode = (o: RelativeTimeOptions): Node => {
	const at = time(o.date);
	const locale = o.locale ?? kitLocale();
	return el(
		"time",
		{
			class: "ui-relative-time",
			datetime: new Date(at).toISOString(),
			title: fullLabel(at, locale),
			lang: o.locale ?? pageLocale(),
		},
		relativeLabel(at, o.now === undefined ? Date.now() : time(o.now), locale),
	);
};
