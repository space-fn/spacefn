import type { Issue, Project } from "./models.ts";

/** An issue's name, such as `APP-12`. */
export const refOf = (project: Pick<Project, "key">, issue: Pick<Issue, "number">) =>
	`${project.key}-${issue.number}`;

/** `APP-12` as its project key and number, if it is one. */
export const parseRef = (ref: string) => {
	const match = /^([A-Z][A-Z0-9]{1,7})-(\d+)$/.exec(ref);
	return match ? { key: match[1]!, number: Number(match[2]) } : undefined;
};
