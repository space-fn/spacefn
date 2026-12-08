/** A size as people write it, such as `"512 MB"` or `"2 GB"`. Every Platform's `memory` takes one. */
export type Size = `${number} ${"MB" | "GB"}`;

const SIZE = /^(\d+(?:\.\d+)?) (MB|GB)$/;

/** A Size in whole megabytes (1 GB is 1024 MB). A malformed one, or one that isn't whole MB, throws. */
export const megabytes = (size: Size): number => {
	const match = SIZE.exec(size);
	const mb = match ? Number(match[1]) * (match[2] === "GB" ? 1024 : 1) : Number.NaN;
	if (!Number.isInteger(mb) || mb <= 0)
		throw new Error(
			`memory: "${size}" is not a size: write a whole number of megabytes, such as "512 MB" or "2 GB".`,
		);
	return mb;
};
