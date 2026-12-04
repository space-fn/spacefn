import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** `"#lib/*": "./lib/*"` gives `lib`. Generated `.space/` is not the app's own code. */
export const importFolders = (imports: unknown): string[] => {
	if (typeof imports !== "object" || imports === null) return [];
	const folders = new Set<string>();
	for (const target of Object.values(imports)) {
		const folder = typeof target === "string" ? /^\.\/([^*]+?)\/\*$/.exec(target)?.[1] : undefined;
		if (folder && folder !== ".space") folders.add(folder);
	}
	return [...folders];
};

/** The app's code folders, from `package.json` `imports`. No `package.json` is none. */
export const loadFolders = async (root: string): Promise<string[]> => {
	const pkg = await readFile(join(root, "package.json"), "utf8").then(
		(text) => JSON.parse(text) as { readonly imports?: unknown },
		() => ({}) as { readonly imports?: unknown },
	);
	return importFolders(pkg.imports);
};
