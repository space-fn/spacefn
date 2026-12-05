/**
 * Adds what's typed to a tags input's values: each comma-separated part,
 * trimmed, once. With `only`, a part must be one of them, matched without case.
 */
export const addTags = (
	values: ReadonlyArray<string>,
	text: string,
	only?: ReadonlyArray<string>,
): ReadonlyArray<string> => {
	const next = [...values];
	for (const part of text.split(",")) {
		const typed = part.trim();
		const tag = only ? only.find((o) => o.toLowerCase() === typed.toLowerCase()) : typed;
		if (tag && !next.includes(tag)) next.push(tag);
	}
	return next;
};
