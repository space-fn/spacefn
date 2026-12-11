/**
 * Running `space` the way the project does: through its own package manager, never `npx`,
 * from the folder that holds `configs/vite.ts`. Pure, so it is testable without VS Code.
 */
import * as fs from "node:fs";
import * as path from "node:path";

export type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

const LOCKFILES: [string, PackageManager][] = [
	["pnpm-lock.yaml", "pnpm"],
	["yarn.lock", "yarn"],
	["bun.lock", "bun"],
	["bun.lockb", "bun"],
	["package-lock.json", "npm"],
];

/** The package manager for `root`: a `packageManager` field, else a lockfile, here or above. */
export function packageManager(
	root: string,
	exists = fs.existsSync,
	read = readText,
): PackageManager {
	for (let dir = root; ; dir = path.dirname(dir)) {
		const pkg = path.join(dir, "package.json");
		if (exists(pkg)) {
			try {
				const field = JSON.parse(read(pkg)).packageManager;
				const name = typeof field === "string" ? field.split("@")[0] : undefined;
				if (name === "pnpm" || name === "yarn" || name === "bun" || name === "npm") return name;
			} catch {
				// An unreadable package.json says nothing; keep looking.
			}
		}
		const lock = LOCKFILES.find(([file]) => exists(path.join(dir, file)));
		if (lock) return lock[1];
		if (dir === path.dirname(dir)) return "npm";
	}
}

function readText(file: string): string {
	return fs.readFileSync(file, "utf8");
}

/** Quotes `arg` for a POSIX shell when it needs it. */
export const quote = (arg: string) =>
	/^[\w./:@=,+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;

/** The shell line that runs `space <args>` with the project's own copy of spacefn. */
export function spaceLine(pm: PackageManager, args: readonly string[]): string {
	const runner = {
		pnpm: "pnpm exec space",
		yarn: "yarn space",
		bun: "bun x space",
		npm: "npm exec -- space",
	}[pm];
	return [runner, ...args.map(quote)].join(" ");
}

/** A `make:*` generator and what to ask for before running it. */
export interface Maker {
	name: string;
	description: string;
	/** The argument to prompt for, if any. */
	ask?: { prompt: string; placeholder: string; flag?: string };
}

export const MAKERS: readonly Maker[] = [
	{
		name: "module",
		description: "A module folder",
		ask: { prompt: "Module name", placeholder: "orders" },
	},
	{
		name: "model",
		description: "A Model in its module",
		ask: { prompt: "Model name", placeholder: "Order" },
	},
	{
		name: "migration",
		description: "A migration file",
		ask: { prompt: "Migration name", placeholder: "create_orders" },
	},
	{
		name: "job",
		description: "A queued Job",
		ask: { prompt: "Job name", placeholder: "SendInvoice" },
	},
	{
		name: "event",
		description: "An Event",
		ask: { prompt: "Event name", placeholder: "OrderShipped" },
	},
	{
		name: "mail",
		description: "A Mail",
		ask: { prompt: "Mail name", placeholder: "InvoicePaidMail" },
	},
	{
		name: "page",
		description: "A Page at a path",
		ask: { prompt: "Page path", placeholder: "orders/[id]" },
	},
	{
		name: "console",
		description: "A console command",
		ask: { prompt: "Command name", placeholder: "monitors:summary" },
	},
	{ name: "auth", description: "Sign up, sign in and the users module" },
	{
		name: "theme",
		description: "A theme.css from a tweakcn or shadcn link",
		ask: {
			prompt: "Theme link (tweakcn or shadcn registry URL)",
			placeholder: "https://tweakcn.com/…",
			flag: "--from",
		},
	},
];

/** The `space` arguments for a generator, given the answer to its prompt. */
export function makeArgs(maker: Maker, answer?: string): string[] {
	const args = [`make:${maker.name}`];
	if (maker.ask && answer) args.push(...(maker.ask.flag ? [maker.ask.flag, answer] : [answer]));
	return args;
}

/** What `space migrate` runs as, from the palette or a migration's CodeLens. */
export interface MigrateOptions {
	db?: string;
	pretend?: boolean;
	seed?: boolean;
	fresh?: boolean;
}

export function migrateArgs({ db, pretend, seed, fresh }: MigrateOptions = {}): string[] {
	return [
		fresh ? "migrate:fresh" : "migrate",
		...(db ? ["--db", db] : []),
		...(pretend && !fresh ? ["--pretend"] : []),
		...(seed && !pretend ? ["--seed"] : []),
	];
}

/** The App folder holding `file`: the nearest folder above it with a `configs/vite.ts`. */
export function appRootOf(file: string, roots: readonly string[]): string | undefined {
	return [...roots]
		.sort((a, b) => b.length - a.length)
		.find((root) => file === root || file.startsWith(root + path.sep));
}

/**
 * `database/<db>/migrations/x.ts` → `<db>`. Only a name spacefn takes for a database: the
 * folder comes from the repository, and its name goes to the terminal, where `quote` is no
 * help on Windows.
 */
export function migrationDb(file: string): string | undefined {
	return /[\\/]database[\\/]([a-z][a-z0-9-]*)[\\/]migrations[\\/][^\\/]+$/.exec(file)?.[1];
}
