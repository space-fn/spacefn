/**
 * Whether a file matches an `accept` list, as the browser's picker reads it:
 * `.pdf`, `image/png` or `image/*`, comma-separated. An empty list takes any.
 */
export const accepts = (file: { readonly name: string; readonly type: string }, accept = "") => {
	const kinds = accept
		.split(",")
		.map((kind) => kind.trim().toLowerCase())
		.filter(Boolean);
	const name = file.name.toLowerCase();
	const type = file.type.toLowerCase();
	return (
		kinds.length === 0 ||
		kinds.some((kind) =>
			kind.startsWith(".")
				? name.endsWith(kind)
				: kind.endsWith("/*")
					? type.startsWith(kind.slice(0, -1))
					: type === kind,
		)
	);
};

/** The dropped files the input takes: those it accepts, and one unless `multiple`. */
export const takenFiles = <F extends { readonly name: string; readonly type: string }>(
	files: ReadonlyArray<F>,
	accept?: string,
	multiple?: boolean,
): ReadonlyArray<F> => {
	const taken = files.filter((file) => accepts(file, accept));
	return multiple ? taken : taken.slice(0, 1);
};
