import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const own = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const template = resolve(own, "template");
/** What differs by Platform: `config/db.ts`, the README and AGENTS.md, and on Cloudflare `infra/app.ts`. */
const platforms = resolve(own, "platforms");

/** Where the app runs: Bun, on a host such as Laravel Cloud, or Cloudflare Workers. */
export type Platform = "cloudflare" | "bun";
export const PLATFORMS: readonly Platform[] = ["bun", "cloudflare"];

/** A Platform as the CLI takes it: `node` is the old name for `bun`, kept for one release. */
export const toPlatform = (value: string): Platform | undefined =>
	value === "node" ? "bun" : PLATFORMS.find((platform) => platform === value);

/** The spacefn release this scaffolder ships with: they're released together, at one version. */
export const SPACEFN_VERSION = `^${(JSON.parse(readFileSync(resolve(own, "package.json"), "utf8")) as { version: string }).version}`;

/** Everything else, at the versions this release was tested with. */
export const VERSIONS: Readonly<Record<string, string>> = {
	effect: "^4.2.1",
	"@effect/vitest": "^4.2.1",
	vite: "^8.3.8",
	tsrs: "7.1.0-beta.tsrs9",
	vitest: "^5.1.1",
	alchemy: "2.0.0-beta.88",
	"@alchemy.run/cloudflare": "2.0.0-beta.88",
	oxlint: "^1.94.0",
	oxfmt: "^0.79.0",
};

/** The ones the spacefn repo's catalog pins, for the starter examples. */
const CATALOG = new Set([
	"alchemy",
	"effect",
	"tsrs",
	"vite",
	"vitest",
	"@alchemy.run/cloudflare",
	"@effect/vitest",
]);

export interface ScaffoldOptions {
	readonly name: string;
	readonly platform: Platform;
	/**
	 * Inside the spacefn repo: spacefn packages as `workspace:*` and the
	 * cataloged ones from the catalog, for the starter examples.
	 */
	readonly workspace?: boolean;
	/** Adds oxlint and oxfmt, with their configs in `configs/` and `lint`, `fmt` and `check` scripts. */
	readonly lint?: boolean;
}

const sorted = (record: Record<string, string>) =>
	Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

/** The app's package.json: on Cloudflare, Alchemy for `infra/app.ts`. */
export const packageJson = ({ name, platform, workspace, lint }: ScaffoldOptions) => {
	const other = (pkg: string) =>
		[pkg, workspace && CATALOG.has(pkg) ? "catalog:" : VERSIONS[pkg]!] as const;
	const cloudflare = platform === "cloudflare";
	return {
		name,
		private: true,
		type: "module",
		// Imports from the app root: config/'s Resources, features in modules/, shared code in lib/, and .space/.
		imports: {
			"#config/*": "./config/*",
			"#lib/*": "./lib/*",
			"#modules/*": "./modules/*",
			"#space/*": "./.space/*",
		},
		scripts: {
			// .space/ is generated; make it as soon as dependencies are in.
			postinstall: "space gen",
			dev: "space dev",
			build: "space build",
			// Cloudflare deploys the Stack; on Bun the host runs the build with `space serve`.
			...(cloudflare ? { deploy: "space deploy" } : { start: "space serve" }),
			docs: "space docs",
			test: "vitest run --config configs/vitest.ts",
			typecheck: "tsrs --noEmit",
			...(lint ? LINT_SCRIPTS : {}),
		},
		dependencies: sorted(
			Object.fromEntries([
				["spacefn", workspace ? "workspace:*" : SPACEFN_VERSION],
				other("effect"),
			]),
		),
		devDependencies: sorted(
			Object.fromEntries([
				...(cloudflare ? [other("alchemy"), other("@alchemy.run/cloudflare")] : []),
				// testApp's tests are Effects: it.effect.
				other("@effect/vitest"),
				// The reader and spacefn's docs, at spacefn's version.
				["spacefn-docs", workspace ? "workspace:*" : SPACEFN_VERSION],
				...(lint ? [other("oxfmt"), other("oxlint")] : []),
				other("tsrs"),
				other("vite"),
				other("vitest"),
			]),
		),
		// npm blocks workerd's install script and warns until the app decides. workerd doesn't need
		// it: the binary comes as an optional dependency, and the script only shortcuts to it.
		...(cloudflare ? { allowScripts: { workerd: false } } : {}),
	};
};

/** The scripts oxlint and oxfmt add. Both read `.gitignore`, so `.space/` and `dist/` are skipped. */
const LINT_SCRIPTS = {
	lint: "oxlint -c configs/oxlint.json",
	fmt: "oxfmt -c configs/oxfmt.json",
	check: "oxfmt -c configs/oxfmt.json --check && oxlint -c configs/oxlint.json && tsrs --noEmit",
};

/** oxlint's settings: its default rules, and unused code as an error. */
const oxlintConfig = `${JSON.stringify(
	{
		$schema: "../node_modules/oxlint/configuration_schema.json",
		rules: { "no-unused-vars": "error" },
	},
	null,
	"\t",
)}\n`;

/**
 * oxfmt's settings: the style the new app is written in, so it starts formatted.
 * Without the override, oxfmt rewrites `yield* x` in a Markdown code sample as `yield * x`.
 * Written out, not stringified: oxfmt keeps the short array on one line.
 */
const oxfmtConfig = `{
	"$schema": "../node_modules/oxfmt/configuration_schema.json",
	"useTabs": true,
	"trailingComma": "all",
	"sortImports": true,
	"sortPackageJson": true,
	"overrides": [
		{
			"files": ["**/*.md"],
			"options": {
				"embeddedLanguageFormatting": "off"
			}
		}
	]
}
`;

/** With oxlint and oxfmt, AGENTS.md and the README say to run `check`. */
const withLint = (dir: string, platform: Platform) => {
	writeFileSync(resolve(dir, "configs", "oxlint.json"), oxlintConfig);
	writeFileSync(resolve(dir, "configs", "oxfmt.json"), oxfmtConfig);
	const replace = (file: string, from: string, to: string) => {
		const path = resolve(dir, file);
		const text = readFileSync(path, "utf8");
		if (!text.includes(from)) throw new Error(`${file} has no "${from}" to replace`);
		writeFileSync(path, text.replace(from, to));
	};
	const [run, test] = platform === "bun" ? ["bun run", "bun run test"] : ["npm run", "npm test"];
	replace(
		"AGENTS.md",
		`Check your work with \`${run} typecheck\` and \`${test}\``,
		`Check your work with \`${run} check\` (format, lint and types) and \`${test}\`; \`${run} fmt\` formats`,
	);
	// The rows go after the test row, and the table is aligned again, as oxfmt would.
	const readme = resolve(dir, "README.md");
	const lines = readFileSync(readme, "utf8").split("\n");
	const at = lines.findIndex((line) => line.startsWith(`| \`${test}\` `));
	lines.splice(
		at + 1,
		0,
		`| \`${run} check\` | Checks formatting (oxfmt), lint (oxlint) and types |`,
		`| \`${run} fmt\` | Formats the code with oxfmt |`,
	);
	let first = at;
	while (lines[first - 1]?.startsWith("|")) first--;
	let last = at;
	while (lines[last + 1]?.startsWith("|")) last++;
	const rows = lines.slice(first, last + 1).map((line) =>
		line
			.split("|")
			.slice(1, -1)
			.map((cell) => cell.trim()),
	);
	const widths = [0, 1].map((col) =>
		Math.max(...rows.filter((_, i) => i !== 1).map((cells) => cells[col]!.length)),
	);
	const table = rows.map((cells, i) =>
		i === 1
			? `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`
			: `| ${cells.map((cell, col) => cell.padEnd(widths[col]!)).join(" | ")} |`,
	);
	lines.splice(first, table.length, ...table);
	writeFileSync(readme, lines.join("\n"));
};

/** A name spacefn takes for a Stack: it becomes the package's name and the deployed resources'. */
const APP_NAME = /^[a-z][a-z0-9-]*$/;

/** Copies the template into `dir` and sets it up for `options.platform`. */
export function scaffold(dir: string, options: ScaffoldOptions): void {
	if (!APP_NAME.test(options.name))
		throw new Error(
			`"${options.name}" is not a valid app name. Use lowercase letters, digits and -, starting with a letter (e.g. my-app).`,
		);
	if (existsSync(dir)) throw new Error(`${dir} already exists`);
	mkdirSync(dir, { recursive: true });
	cpSync(template, dir, { recursive: true });
	cpSync(resolve(platforms, options.platform), dir, { recursive: true });
	// npm drops .gitignore files from packages, so the template ships it as gitignore.
	renameSync(resolve(dir, "gitignore"), resolve(dir, ".gitignore"));
	writeFileSync(
		resolve(dir, "package.json"),
		`${JSON.stringify(packageJson(options), null, "\t")}\n`,
	);
	// A Cloudflare Stack is named after the app.
	const stack = resolve(dir, "infra", "app.ts");
	if (existsSync(stack))
		writeFileSync(
			stack,
			readFileSync(stack, "utf8").replace(
				'Stack.make("spacefn-app"',
				`Stack.make(${JSON.stringify(options.name)}`,
			),
		);
	// pnpm reads its own setting, not npm's allowScripts, and stops the install until the app decides.
	// Not inside the spacefn repo: a nested pnpm-workspace.yaml would split the app off the repo's workspace.
	if (options.platform === "cloudflare" && !options.workspace)
		writeFileSync(resolve(dir, "pnpm-workspace.yaml"), "allowBuilds:\n  workerd: false\n");
	if (options.lint) withLint(dir, options.platform);
}
