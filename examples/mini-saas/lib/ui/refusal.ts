// What a page says when a Command refuses: the error's own message, or a fallback.

interface Refusal {
	readonly _tag: string;
	readonly message?: string;
}

export const refusal = (error: Refusal, fallback = "That didn't work. Try again."): string => {
	if (error._tag === "FieldErrors") return "Check the fields above.";
	return error.message || fallback;
};
