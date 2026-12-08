import { existsSync } from "node:fs";
// space make:notification <Name>: a Notification in modules/<module>/notifications.ts,
// and with --table the notifications table its database Delivery writes.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import {
	appendToFile,
	className,
	createFile,
	generator,
	makeError,
	moduleOption,
	pickDb,
	pickModule,
	words,
} from "./generator.ts";
import { dbOption, nextStamp } from "./migration.ts";

/** The notifications table, as the database Delivery reads and writes it. */
export const notificationsMigration = [
	'import { Migration } from "spacefn";',
	"",
	"export default Migration.make((schema) =>",
	'\tschema.create("notifications", (t) => {',
	'\t\tt.uuid("id").primary();',
	'\t\tt.string("recipient_type");',
	'\t\tt.string("recipient_id");',
	'\t\tt.string("type");',
	'\t\tt.text("data");',
	'\t\tt.bigInteger("read_at").nullable();',
	'\t\tt.bigInteger("created_at");',
	'\t\tt.index(["recipient_type", "recipient_id"]);',
	"\t}),",
	");",
	"",
].join("\n");

/** The module whose models.ts declares the Model `name`. */
export const modelModule = (root: string, name: string) =>
	Effect.gen(function* () {
		const dir = join(root, "modules");
		const modules = existsSync(dir) ? yield* Effect.promise(() => readdir(dir)) : [];
		for (const module of modules) {
			const file = join(dir, module, "models.ts");
			if (!existsSync(file)) continue;
			const source = yield* Effect.promise(() => readFile(file, "utf8"));
			if (new RegExp(`export class ${name} extends Model\\.Class\\b`).test(source)) return module;
		}
		return yield* makeError(
			`No module declares the Model ${name}`,
			"Pass --for with a Model in a modules/<module>/models.ts, or make one with space make:model.",
		);
	});

export default generator({
	name: "notification",
	description:
		"A Notification in modules/<module>/notifications.ts: send it with Notify.send; --table makes the table it is stored in",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. InvoicePaid")),
		for: Flag.String("for").pipe(
			Flag.withDescription("The Model it is told to. Default: User"),
			Flag.withDefault("User"),
		),
		module: moduleOption,
		table: Flag.Boolean("table").pipe(
			Flag.withDescription("Also write the migration of the notifications table"),
		),
		db: dbOption,
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Notification");
			const For = yield* className(input.for, "Model");
			const module = yield* pickModule(root, Option.getOrUndefined(input.module));
			const forModule = yield* modelModule(root, For);
			const title = words(Name).join(" ");
			const written = [
				yield* appendToFile(root, `modules/${module}/notifications.ts`, {
					name: Name,
					imports: [
						{ from: "spacefn", names: ["Notification"] },
						{ from: `#modules/${forModule}/models.ts`, names: [For] },
					],
					code: [
						`/** Send it with Notify.send(to, new ${Name}({})), from a Notify.job's list. */`,
						`export class ${Name} extends Notification.Class<${Name}>("${Name}")(`,
						"\t{},",
						"\t{",
						`\t\tfor: ${For},`,
						`\t\tdatabase: () => ({ title: "${title.charAt(0).toUpperCase() + title.slice(1)}" }),`,
						"\t},",
						") {}",
						"",
					].join("\n"),
				}),
			];
			if (!input.table) return written;
			const db = yield* pickDb(root, Option.getOrUndefined(input.db));
			const dir = `database/${db}/migrations`;
			const stamp = yield* nextStamp(join(root, dir), new Date());
			written.push(
				yield* createFile(root, `${dir}/${stamp}_create_notifications.ts`, notificationsMigration),
			);
			return written;
		}),
});
