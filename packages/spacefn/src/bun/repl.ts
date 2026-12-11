// `space repl`'s session, run in the CLI through Vite like a console command:
// the App's services with databases the CLI opens itself, and a prompt that
// runs Effects on them.
import { inspect } from "node:util";
import { Script } from "node:vm";

import { createClient, type Client } from "@libsql/client";
import { Cause, Config, Effect, Exit, Layer, ManagedRuntime, Redacted, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import { type ManifestDb, type SpaceApp, type SpaceManifest } from "spacefn";
import { formatSpaceError, SpaceError } from "spacefn/internal/runtime";
import {
	appServices,
	DbConnector,
	libsqlConnection,
	postgres,
	StartupMigrations,
	transactional,
	type DbConnection,
	type Unchecked,
} from "spacefn/internal/runtime";

import { platform } from "./app.ts";
import { connect } from "./db.ts";

/** How the session reaches its databases, set by `space repl`. */
export interface ReplSession {
	/** Local SQLite files by database name: the ones `space dev` keeps for D1 and DO SQLite. */
	readonly files: Readonly<Record<string, string>>;
	/** A stage's databases, from its env: `<BINDING>_URL` only, never a local default. */
	readonly stage: boolean;
	/** Writes fail, unless `--write`. */
	readonly readOnly: boolean;
}

const readOnlyError = (statement: string) =>
	new SpaceError({
		code: "REPL_READ_ONLY",
		message: `This session is read-only: ${statement.trim().split(/\s+/).slice(0, 3).join(" ")}… writes`,
		hint: "Start it with space repl --stage <stage> --write to change data.",
	});

const READ =
	/^\s*(?:select|explain|values|pragma\s+\w+\s*;?\s*$|begin|commit|end|rollback|savepoint|release)\b/i;
const WRITE =
	/\b(?:insert|update|delete|replace|create|drop|alter|truncate|attach|detach|vacuum|reindex)\b/i;

/** Whether a statement only reads: `SELECT`, `WITH` without a write, `EXPLAIN`, a read `PRAGMA`. */
export const readsOnly = (sql: string): boolean => {
	if (/^\s*with\b/i.test(sql)) return !WRITE.test(sql);
	return READ.test(sql);
};

const sqlOf = (statement: unknown): string => {
	if (typeof statement === "string") return statement;
	const sql = (statement as { sql?: unknown } | null)?.sql;
	return typeof sql === "string" ? sql : "";
};

const guard = (statement: unknown) => {
	const sql = sqlOf(statement);
	if (!readsOnly(sql)) throw readOnlyError(sql);
};

/** A libSQL client that throws on any statement that isn't a read. */
const readOnlyClient = (client: Client): Client =>
	new Proxy(client, {
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			if (key === "execute")
				return (statement: unknown, ...rest: unknown[]) => {
					guard(statement);
					return (value as Function).call(target, statement, ...rest);
				};
			if (key === "batch")
				return (statements: readonly unknown[], ...rest: unknown[]) => {
					statements.forEach(guard);
					return (value as Function).call(target, statements, ...rest);
				};
			if (key === "executeMultiple" || key === "migrate")
				return () => Promise.reject(readOnlyError(String(key)));
			if (key === "transaction")
				return async (...args: unknown[]) =>
					readOnlyClient(await (value as Function).apply(target, args));
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

const stageUrl = (db: Unchecked<ManifestDb>) =>
	Config.Redacted(`${db.binding}_URL`).pipe(
		Effect.mapError(
			() =>
				new SpaceError({
					code: "REPL_STAGE_URL",
					message: `Set ${db.binding}_URL to the ${db.name} database's URL in the stage's env file`,
					hint: "space repl --stage reads .env.<stage>.",
				}),
		),
	);

/** Postgres asks every connection of the pool to refuse writes. */
const readOnlyPostgresUrl = (url: string) =>
	`${url}${url.includes("?") ? "&" : "?"}options=${encodeURIComponent("-c default_transaction_read_only=on")}`;

const stageDatabase = (db: Unchecked<ManifestDb>, readOnly: boolean) =>
	Effect.gen(function* () {
		const url = yield* stageUrl(db);
		if (db.driver === "postgres")
			return yield* postgres({
				url: readOnly ? Redacted.make(readOnlyPostgresUrl(Redacted.value(url))) : url,
				maxConnections: 2,
			});
		const token = yield* Config.Redacted(`${db.binding}_AUTH_TOKEN`).pipe(Config.option);
		const client = yield* Effect.acquireRelease(
			Effect.sync(() =>
				createClient({
					url: Redacted.value(url),
					...(token._tag === "Some" ? { authToken: Redacted.value(token.value) } : {}),
				}),
			),
			(c) => Effect.sync(() => c.close()),
		);
		return yield* libsqlConnection(readOnly ? readOnlyClient(client) : client);
	});

/** The SQLite file `space dev` keeps for a D1 or DO SQLite database, on Node's own driver. */
const sqliteFile = (filename: string): Effect.Effect<DbConnection, unknown, Scope.Scope> =>
	Effect.gen(function* () {
		const { SqliteClient } = yield* Effect.promise(() => import("@effect/sql-sqlite-node"));
		return transactional(yield* SqliteClient.make({ filename }));
	}).pipe(Effect.provide(Reactivity.layer));

/** How a session opens each database: never migrating it. */
export const replConnect =
	(session: ReplSession) =>
	(db: Unchecked<ManifestDb>): Effect.Effect<DbConnection, unknown, Scope.Scope> => {
		const file = session.files[db.name];
		if (file !== undefined) return sqliteFile(file);
		if (session.stage) return stageDatabase(db, session.readOnly);
		return connect(db);
	};

/**
 * The Bun Platform with the session's databases: what `spacefn/platform`
 * gives an App's entry in `space repl`, whichever Platform it deploys to.
 */
export const replPlatform =
	(session: ReplSession) => (manifest: Pick<SpaceManifest, "resources" | "dev">) =>
		Layer.mergeAll(
			platform(manifest),
			Layer.succeed(DbConnector, replConnect(session)),
			Layer.succeed(StartupMigrations, false),
		);

/** The code a line runs: a line with `yield*` runs in `Effect.gen`. */
export type ReplInput =
	| { readonly kind: "code"; readonly code: string }
	| { readonly kind: "gen"; readonly code: string; readonly assign?: string };

const DECLARATION = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]*?);?\s*$/;

const compiles = (code: string) => {
	try {
		new Script(code);
		return true;
	} catch {
		return false;
	}
};

/**
 * What a line becomes. `const post = yield* Post.find(id)` runs
 * `Effect.gen(function* () { return (Post.find(id)) })`, with `yield*` kept, and
 * keeps the result as `post` for the next lines.
 */
export const replInput = (line: string): ReplInput => {
	if (!/\byield\s*\*/.test(line)) return { kind: "code", code: line };
	const declared = DECLARATION.exec(line);
	const [assign, body] = declared ? [declared[1], declared[2]!] : [undefined, line];
	const expression = `Effect.gen(function* () { return (${body.replace(/;\s*$/, "")}\n) })`;
	const code = compiles(expression) ? expression : `Effect.gen(function* () { ${body}\n })`;
	return assign === undefined ? { kind: "gen", code } : { kind: "gen", code, assign };
};

const show = (value: unknown, colors: boolean) => inspect(value, { colors, depth: 4 });

const failure = (cause: Cause.Cause<unknown>) => {
	const error = Cause.squash(cause);
	return error instanceof SpaceError ? formatSpaceError(error) : Cause.pretty(cause);
};

/** Each name a module exports, the first module's when two export one; the others listed. */
export const replScope = (
	modules: readonly (readonly [file: string, exports: Readonly<Record<string, unknown>>])[],
	globals: Readonly<Record<string, unknown>> = {},
) => {
	const scope: Record<string, unknown> = { ...globals };
	const from = new Map<string, string>();
	const clashes: string[] = [];
	for (const [file, exports] of modules)
		for (const [name, value] of Object.entries(exports)) {
			if (name === "default") continue;
			const first = from.get(name) ?? (name in globals ? "spacefn" : undefined);
			if (first !== undefined) {
				clashes.push(`${name} from ${file} (${first}'s is in scope)`);
				continue;
			}
			from.set(name, file);
			scope[name] = value;
		}
	return { scope, names: [...from.keys()].sort(), clashes };
};

export interface ReplOptions {
	/** The module files whose exports are in scope, with their exports. */
	readonly modules: readonly (readonly [string, Readonly<Record<string, unknown>>])[];
	/** Names in scope besides the modules': `Effect`. */
	readonly globals: Readonly<Record<string, unknown>>;
	/** Printed first: the App and its databases. */
	readonly banner: string;
	readonly input?: NodeJS.ReadableStream;
	readonly output?: NodeJS.WritableStream;
}

/**
 * Runs the prompt until `.exit` or the end of input, on the App's services,
 * then closes them. A failure to start them is the exit's error.
 */
export const runRepl = async (
	entry: SpaceApp,
	options: ReplOptions,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> => {
	const output = options.output ?? process.stdout;
	const runtime = ManagedRuntime.make(appServices(entry) as Layer.Layer<any, unknown>);
	const started = await runtime.runPromiseExit(Effect.void);
	if (Exit.isFailure(started)) {
		await runtime.dispose();
		return { ok: false, error: failure(started.cause) };
	}
	const { scope, names, clashes } = replScope(options.modules, options.globals);
	output.write(
		[
			options.banner,
			`In scope: ${["Effect", ...names].join(", ")}`,
			...clashes.map((clash) => `  not in scope: ${clash}`),
			"A line with yield* runs in Effect.gen; an Effect runs. .exit leaves.",
			"",
		].join("\n"),
	);
	const { start, Recoverable } = await import("node:repl");
	const terminal = (output as { isTTY?: boolean }).isTTY === true;
	// Lines run in order, even when input arrives at once.
	let queue = Promise.resolve();
	const server = start({
		prompt: "space> ",
		input: options.input ?? process.stdin,
		output,
		terminal,
		useColors: terminal,
		ignoreUndefined: true,
		writer: (value) =>
			typeof value === "string" && value.startsWith("\0") ? value.slice(1) : show(value, terminal),
		eval: (line, context, _file, done) => {
			const input = replInput(line);
			let script: Script;
			try {
				script = new Script(input.code, { filename: "repl" });
			} catch (error) {
				if (
					error instanceof SyntaxError &&
					/Unexpected end of input|missing \)/.test(error.message)
				)
					return done(new Recoverable(error), undefined);
				return done(error as Error, undefined);
			}
			// A line runs once the one before has, so it sees what that one declared.
			queue = queue.then(async () => {
				let value: unknown;
				try {
					value = script.runInContext(context);
				} catch (error) {
					return done(error as Error, undefined);
				}
				const exit = await runtime.runPromiseExit(
					Effect.isEffect(value)
						? (value as Effect.Effect<unknown, unknown>)
						: Effect.promise(() => Promise.resolve(value)),
				);
				if (Exit.isFailure(exit)) return done(null, `\0${failure(exit.cause)}`);
				if (input.kind === "gen" && input.assign !== undefined) context[input.assign] = exit.value;
				done(null, exit.value);
			});
		},
	});
	Object.assign(server.context, scope);
	await new Promise<void>((resolve) => server.once("exit", resolve));
	await queue;
	await runtime.dispose();
	return { ok: true };
};
