import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Effect, Option } from "effect";
import { Flag } from "effect/cli";

import { AUTH_TEMPLATES } from "./auth-templates.ts";
import { dbExport, generator, makeError, pascal, resourceDir, type Written } from "./generator.ts";
import { dbOption, timestamp } from "./migration.ts";

/** The template that becomes `database/<db>/migrations/<timestamp>_create_users.ts`. */
export const MIGRATION_TEMPLATE = "database/{{db}}/migrations/create_users.ts";

export interface MakeAuthResult {
	readonly db: string;
	/** Paths from the app root. */
	readonly written: readonly string[];
	/** Paths that were there already, left as they were. */
	readonly skipped: readonly string[];
	/** What to change in the files spacefn doesn't write: entry.ts, config/ or infra/app.ts, and .env. */
	readonly nextSteps: string;
}

/** The database folder: the one given, else the only one in `database/`. */
const pickDb = async (root: string, db: string | undefined) => {
	if (db !== undefined) {
		if (!existsSync(join(root, "database", db)))
			throw new Error(`There is no database/${db}/ folder. Add the database first`);
		return db;
	}
	const folders = (await readdir(join(root, "database"), { withFileTypes: true }).catch(() => []))
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	if (folders.length === 1) return folders[0]!;
	throw new Error(
		folders.length === 0
			? "There is no database/ folder. Add a database first"
			: `Pick the database for users with --db: ${folders.join(", ")}`,
	);
};

/** The Apps with a folder of their own, `app/<name>/entry.ts`: none when the Stack has one App. */
export const appFolders = async (root: string) =>
	(await readdir(join(root, "app"), { withFileTypes: true }).catch(() => []))
		.filter((entry) => entry.isDirectory() && existsSync(join(root, "app", entry.name, "entry.ts")))
		.map((entry) => entry.name);

/** The App's folder: the one given, else none with one App. Several Apps need `--app`. */
export const pickFolder = async (
	root: string,
	app: string | undefined,
	what = "the sign-in Pages",
) => {
	const folders = await appFolders(root);
	if (app !== undefined) {
		if (!folders.includes(app))
			throw new Error(`There is no app/${app}/entry.ts. Pick one of: ${folders.join(", ")}`);
		return app;
	}
	if (folders.length === 0) return undefined;
	throw new Error(`Pick the App for ${what} with --app: ${folders.join(", ")}`);
};

/**
 * The App the test boots, on Cloudflare: the `App.make` of `folder` in infra/app.ts, else the
 * first one, else `Web`, as create-spacefn names it. A Bun app's test boots `app/entry.ts`.
 */
export const testedApp = async (root: string, folder: string | undefined) => {
	if (resourceDir(root) === "config") return undefined;
	const source = await readFile(join(root, "infra/app.ts"), "utf8").catch(() => "");
	const named =
		folder === undefined
			? undefined
			: new RegExp(`export const (\\w+) = App\\.make\\(\\s*["']${folder}["']`).exec(source)?.[1];
	return named ?? /export const (\w+) = App\.make\(/.exec(source)?.[1] ?? "Web";
};

/**
 * The template files for `db`, exported as `Db` from `config/db.ts`, and the App `app`, at
 * their paths from the app root. With several Apps, `folder` is the App's folder in `app/`,
 * for its routes.
 */
export const renderAuth = (
	db: string,
	app: string | undefined,
	now = new Date(),
	folder?: string,
	Db = pascal(db),
): Readonly<Record<string, string>> =>
	Object.fromEntries(
		Object.entries(AUTH_TEMPLATES).map(([path, text]) => [
			path === MIGRATION_TEMPLATE
				? `database/${db}/migrations/${timestamp(now)}_create_users.ts`
				: (app === undefined ? path : path.replace(/^config\//, "infra/"))
						.replaceAll("{{db}}", db)
						.replace(/^app\//, folder === undefined ? "app/" : `app/${folder}/`),
			(app === undefined ? text : onCloudflare(text, app))
				.replaceAll("{{Db}}", Db)
				.replaceAll("{{db}}", db)
				.replaceAll(
					"app/entry.ts",
					folder === undefined ? "app/entry.ts" : `app/${folder}/entry.ts`,
				),
		]),
	);

/** A template for a Cloudflare Stack: Resources in `infra/`, and the test boots the App from infra/app.ts. */
const onCloudflare = (text: string, app: string) =>
	text
		.replaceAll("#config/", "#infra/")
		.replace('import entry from "../../app/entry.ts";', `import { ${app} } from "#infra/app.ts";`)
		.replaceAll("testApp(entry,", `testApp(${app},`)
		.replace("declared here, set in .env.", "add these to the App's `uses` in infra/app.ts.");

const nextSteps = (
	db: string,
	folder: string | undefined,
	dir: "infra" | "config",
) => `Next, in the files that are yours:

  ${folder === undefined ? "app" : `app/${folder}`}/entry.ts
    import { Auth, Schedule } from "spacefn";
    import { SendPasswordReset, SendVerification } from "#modules/users/jobs.ts";
    import { User } from "#modules/users/models.ts";

    services: [..., Auth.session({ user: User, tokens: true }), ...],
    jobs: [SendVerification, SendPasswordReset],
    schedule: [Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)],

${
	dir === "infra"
		? `  infra/app.ts
    import { Crypt } from "spacefn";
    import { AppUrl, AuthMail } from "./auth.ts";
    uses: [..., AppUrl, AuthMail, Crypt.Key],   (the links in mail are signed with APP_KEY)`
		: `  config/env.ts, unless a file in config/ exports it already
    import { Crypt } from "spacefn";
    export const AppKey = Crypt.Key;   (the links in mail are signed with APP_KEY)`
}

  .env
    APP_KEY=   (space key:generate)
    APP_URL=http://localhost:5173   (the App's own address; each stage's .env.<stage> has its own)

Then: space migrate --db ${db}`;

/**
 * `space make:auth`: writes a users module the app owns: the User Model and its
 * migration (users and sessions), sign-up, sign-in, sign-out and password-reset
 * Commands, their Pages, email verification through a Job and Mail, and a test.
 * Never overwrites a file.
 */
export const makeAuth = async (
	root: string,
	options: {
		readonly db?: string | undefined;
		readonly app?: string | undefined;
		readonly now?: Date;
	} = {},
): Promise<MakeAuthResult> => {
	const db = await pickDb(root, options.db);
	const folder = await pickFolder(root, options.app);
	const migrations = join(root, "database", db, "migrations");
	const hasUsers = (await readdir(migrations).catch(() => [] as string[])).some((file) =>
		file.endsWith("_create_users.ts"),
	);
	const written: string[] = [];
	const skipped: string[] = [];
	for (const [path, text] of Object.entries(
		renderAuth(db, await testedApp(root, folder), options.now, folder, dbExport(root, db).name),
	)) {
		const target = join(root, path);
		if (existsSync(target) || (hasUsers && path.endsWith("_create_users.ts"))) {
			skipped.push(path);
			continue;
		}
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, text);
		written.push(path);
	}
	return { db, written, skipped, nextSteps: nextSteps(db, folder, resourceDir(root)) };
};

export default generator({
	name: "auth",
	description: "A users module: sign-up, sign-in, password reset and email verification",
	config: {
		db: dbOption,
		app: Flag.String("app").pipe(
			Flag.withDescription(
				"The App for the sign-in Pages, when there are several: app/<app>/routes/",
			),
			Flag.optional,
		),
	},
	run: (root, { db, app }) =>
		Effect.tryPromise({
			try: () => makeAuth(root, { db: Option.getOrUndefined(db), app: Option.getOrUndefined(app) }),
			catch: (cause) =>
				makeError(
					cause instanceof Error ? cause.message : String(cause),
					"See space make:auth --help.",
				),
		}).pipe(
			Effect.map((result) => ({
				written: [
					...result.written.map((file): Written => ({ file, action: "created" })),
					...result.skipped.map((file): Written => ({ file, action: "kept" })),
				],
				next: result.nextSteps,
			})),
		),
});
