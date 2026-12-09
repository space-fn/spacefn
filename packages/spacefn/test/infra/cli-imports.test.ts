// `space` starts in every app, whichever Platform it deploys to, so nothing it loads at startup
// may need an optional peer: a Bun app has no `@alchemy.run/cloudflare`, a Cloudflare app no
// `@alchemy.run/docker`. Those load with `import()` where a command needs them.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import pkg from "../../package.json" with { type: "json" };

const OPTIONAL = Object.keys(pkg.peerDependenciesMeta);
const CLI = resolve(import.meta.dirname, "../../src/infra/cli.ts");

/** The specifiers a module imports statically, type-only imports left out. */
const staticImports = (source: string): string[] =>
	[
		...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"([^"]+)"/gms),
		...source.matchAll(/^import\s+"([^"]+)"/gm),
	].map((match) => match[1]!);

/** Every bare package the CLI loads at startup, following its relative imports. */
const startupPackages = (): Map<string, string> => {
	const packages = new Map<string, string>();
	const seen = new Set<string>();
	const visit = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const specifier of staticImports(readFileSync(file, "utf8"))) {
			if (specifier.startsWith(".")) visit(resolve(dirname(file), specifier));
			else packages.set(specifier, file);
		}
	};
	visit(CLI);
	return packages;
};

describe("space's startup imports", () => {
	it("load no optional peer", () => {
		const offenders = [...startupPackages()]
			.filter(([specifier]) =>
				OPTIONAL.some((peer) => specifier === peer || specifier.startsWith(`${peer}/`)),
			)
			.map(([specifier, file]) => `${specifier} from ${file}`);
		expect(offenders).toEqual([]);
	});
});
