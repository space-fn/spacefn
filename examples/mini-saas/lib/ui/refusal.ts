// What a page says when a Command refuses. An error's `message` types as a string on every
// error, but only some carry one: TooManyRequests, for one, has none, and says nothing.

interface Refusal {
	readonly _tag: string;
	readonly message?: string;
	readonly retryAfterSeconds?: number | undefined;
}

export const refusal = (error: Refusal, fallback = "That didn't work. Try again."): string => {
	if (error._tag === "FieldErrors") return "Check the fields above.";
	if (error._tag === "TooManyRequests")
		return error.retryAfterSeconds === undefined
			? "Too many tries. Wait a little and try again."
			: `Too many tries. Try again in ${error.retryAfterSeconds} seconds.`;
	return error.message || fallback;
};
