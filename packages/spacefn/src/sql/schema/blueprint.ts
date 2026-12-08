/**
 * The schema builder that migrations are written with. It only records what a
 * migration asks for, as plain data ({@link SchemaOp}); `compile.ts` turns
 * that into each dialect's SQL and `snapshot.ts` replays it into a snapshot.
 */

/** The SQL dialects the schema builder renders. Only SQLite has drivers so far. */
export type Dialect = "sqlite" | "postgres" | "mysql";

export const DIALECTS: readonly Dialect[] = ["sqlite", "postgres", "mysql"];

/** A column's portable type. `id` is an auto-incrementing integer primary key. */
export type ColumnType =
	| "id"
	| "integer"
	| "bigInteger"
	| "float"
	| "decimal"
	| "string"
	| "text"
	| "boolean"
	| "date"
	| "dateTime"
	| "json"
	| "binary"
	| "uuid";

export type ReferentialAction = "cascade" | "set null" | "restrict" | "no action";

export interface ForeignKey {
	readonly columns: readonly string[];
	readonly table: string;
	readonly references: readonly string[];
	readonly onDelete?: ReferentialAction;
	readonly onUpdate?: ReferentialAction;
}

/** A column default: a literal value, or the current time. */
export type ColumnDefault =
	| { readonly kind: "value"; readonly value: string | number | boolean | null }
	| { readonly kind: "now" };

export interface ColumnDef {
	readonly name: string;
	readonly type: ColumnType;
	readonly nullable: boolean;
	readonly default?: ColumnDefault;
	readonly primary: boolean;
	readonly unique: boolean;
	readonly index: boolean;
	/** `string`'s length. */
	readonly length?: number;
	/** `decimal`'s precision and scale. */
	readonly precision?: number;
	readonly scale?: number;
	/** `foreignId(...).constrained()`. */
	readonly references?: Omit<ForeignKey, "columns">;
}

export interface IndexDef {
	readonly name: string;
	readonly columns: readonly string[];
	readonly unique: boolean;
}

export interface TableChanges {
	readonly add: readonly ColumnDef[];
	readonly drop: readonly string[];
	readonly rename: readonly { readonly from: string; readonly to: string }[];
	readonly indexes: readonly IndexDef[];
	readonly dropIndexes: readonly string[];
	readonly primary?: readonly string[];
	readonly foreign: readonly ForeignKey[];
}

/** One step of a migration, as the schema builder records it. */
export type SchemaOp =
	| ({ readonly kind: "create"; readonly table: string } & TableChanges)
	| ({ readonly kind: "alter"; readonly table: string } & TableChanges)
	| { readonly kind: "drop"; readonly table: string; readonly ifExists: boolean }
	| { readonly kind: "rename"; readonly from: string; readonly to: string }
	| { readonly kind: "raw"; readonly sql: string }
	| { readonly kind: "on"; readonly dialect: Dialect; readonly ops: readonly SchemaOp[] };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A column being declared: chain modifiers such as `.nullable()` or `.unique()`. */
export class Column {
	/** @internal */
	readonly def: Mutable<ColumnDef>;
	constructor(def: Mutable<ColumnDef>) {
		this.def = def;
	}
	/** Allows NULL. Columns are NOT NULL unless they say so. */
	nullable(nullable = true): this {
		this.def.nullable = nullable;
		return this;
	}
	/** The value a row gets when an insert leaves the column out. */
	default(value: string | number | boolean | null): this {
		this.def.default = { kind: "value", value };
		return this;
	}
	/** Defaults to the time of the insert. */
	useCurrent(): this {
		this.def.default = { kind: "now" };
		return this;
	}
	unique(): this {
		this.def.unique = true;
		return this;
	}
	index(): this {
		this.def.index = true;
		return this;
	}
	primary(): this {
		this.def.primary = true;
		return this;
	}
}

/** `shop_id` names the `shops` table. */
const tableOf = (column: string) => {
	const base = column.replace(/_id$/, "");
	if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
	if (/(s|x|z|ch|sh)$/.test(base)) return `${base}es`;
	return `${base}s`;
};

/** `t.foreignId("shop_id")`: an integer column that can point at another table's id. */
export class ForeignIdColumn extends Column {
	/** References `table` (from the column's name by default: `shop_id` is `shops`) on `column`. */
	constrained(table: string = tableOf(this.def.name), column = "id"): this {
		this.def.references = { table, references: [column] };
		return this;
	}
	onDelete(action: ReferentialAction): this {
		this.def.references = { ...this.reference("onDelete"), onDelete: action };
		return this;
	}
	onUpdate(action: ReferentialAction): this {
		this.def.references = { ...this.reference("onUpdate"), onUpdate: action };
		return this;
	}
	cascadeOnDelete(): this {
		return this.onDelete("cascade");
	}
	nullOnDelete(): this {
		return this.nullable().onDelete("set null");
	}
	private reference(modifier: string) {
		if (!this.def.references)
			throw new Error(`${this.def.name}: call .constrained() before .${modifier}()`);
		return this.def.references;
	}
}

const indexName = (table: string, columns: readonly string[], suffix: string) =>
	`${table}_${columns.join("_")}_${suffix}`.replace(/[^A-Za-z0-9_]/g, "_");

/**
 * The table a `schema.create` or `schema.table` callback receives:
 * `t.id(); t.string("slug").unique(); t.timestamps();`
 */
export class Blueprint {
	/** @internal */
	readonly columns: Column[] = [];
	/** @internal */
	readonly changes: {
		drop: string[];
		rename: { from: string; to: string }[];
		indexes: IndexDef[];
		dropIndexes: string[];
		primary?: readonly string[];
		foreign: ForeignKey[];
	} = {
		drop: [],
		rename: [],
		indexes: [],
		dropIndexes: [],
		foreign: [],
	};
	readonly table: string;
	constructor(table: string) {
		this.table = table;
	}

	private column<C extends Column>(
		make: new (def: Mutable<ColumnDef>) => C,
		name: string,
		type: ColumnType,
		extra: Partial<ColumnDef> = {},
	): C {
		const column = new make({
			name,
			type,
			nullable: false,
			primary: false,
			unique: false,
			index: false,
			...extra,
		});
		this.columns.push(column);
		return column;
	}

	/** An auto-incrementing integer primary key. */
	id(name = "id"): Column {
		return this.column(Column, name, "id", { primary: true });
	}
	integer(name: string): Column {
		return this.column(Column, name, "integer");
	}
	bigInteger(name: string): Column {
		return this.column(Column, name, "bigInteger");
	}
	float(name: string): Column {
		return this.column(Column, name, "float");
	}
	decimal(name: string, precision = 8, scale = 2): Column {
		return this.column(Column, name, "decimal", { precision, scale });
	}
	string(name: string, length = 255): Column {
		return this.column(Column, name, "string", { length });
	}
	text(name: string): Column {
		return this.column(Column, name, "text");
	}
	boolean(name: string): Column {
		return this.column(Column, name, "boolean");
	}
	date(name: string): Column {
		return this.column(Column, name, "date");
	}
	dateTime(name: string): Column {
		return this.column(Column, name, "dateTime");
	}
	/** The same as {@link dateTime}. */
	timestamp(name: string): Column {
		return this.dateTime(name);
	}
	/** `created_at` and `updated_at`, set to the time of the insert. */
	timestamps(): void {
		this.dateTime("created_at").useCurrent();
		this.dateTime("updated_at").useCurrent();
	}
	json(name: string): Column {
		return this.column(Column, name, "json");
	}
	/** A `Model.Translated` field's column: JSON that maps each Locale to its value. */
	translated(name: string): Column {
		return this.json(name);
	}
	/** An `Model.Attachment.field`'s column: nullable JSON that holds the file's key, name, size and type. */
	attachment(name: string): Column {
		return this.json(name).nullable();
	}
	binary(name: string): Column {
		return this.column(Column, name, "binary");
	}
	uuid(name: string): Column {
		return this.column(Column, name, "uuid");
	}
	/** An integer column for another table's id: `t.foreignId("shop_id").constrained()`. */
	foreignId(name: string): ForeignIdColumn {
		return this.column(ForeignIdColumn, name, "bigInteger");
	}

	/** An index on `columns`, named `<table>_<columns>_index` unless `name` is given. */
	index(columns: string | readonly string[], name?: string): void {
		const list = typeof columns === "string" ? [columns] : columns;
		this.changes.indexes.push({
			name: name ?? indexName(this.table, list, "index"),
			columns: list,
			unique: false,
		});
	}
	unique(columns: string | readonly string[], name?: string): void {
		const list = typeof columns === "string" ? [columns] : columns;
		this.changes.indexes.push({
			name: name ?? indexName(this.table, list, "unique"),
			columns: list,
			unique: true,
		});
	}
	/** A composite primary key. For one column, use `.primary()` on it. */
	primary(columns: readonly string[]): void {
		this.changes.primary = columns;
	}
	/** A foreign key over `columns`, for keys `foreignId` doesn't cover. */
	foreign(key: ForeignKey): void {
		this.changes.foreign.push(key);
	}

	dropColumn(...names: readonly string[]): void {
		this.changes.drop.push(...names);
	}
	renameColumn(from: string, to: string): void {
		this.changes.rename.push({ from, to });
	}
	dropIndex(name: string): void {
		this.changes.dropIndexes.push(name);
	}
	/** Drops `<table>_<column>_unique` (or the index named `name`). */
	dropUnique(column: string): void {
		this.changes.dropIndexes.push(
			column.includes("_unique") ? column : indexName(this.table, [column], "unique"),
		);
	}

	/** @internal */
	build(): TableChanges {
		const add = this.columns.map((column) => column.def as ColumnDef);
		return {
			...this.changes,
			add,
			indexes: [
				...add
					.filter((c) => c.unique || c.index)
					.map((c) => ({
						name: indexName(this.table, [c.name], c.unique ? "unique" : "index"),
						columns: [c.name],
						unique: c.unique,
					})),
				...this.changes.indexes,
			],
			foreign: [
				...add.flatMap((c) => (c.references ? [{ columns: [c.name], ...c.references }] : [])),
				...this.changes.foreign,
			],
		};
	}
}

/** What a migration's callback receives. Each call records one step. */
export class SchemaBuilder {
	/** @internal */
	readonly ops: SchemaOp[] = [];

	/** `schema.create("shops", (t) => { t.id(); t.string("slug").unique(); })` */
	create(table: string, define: (t: Blueprint) => void): this {
		const blueprint = new Blueprint(table);
		define(blueprint);
		this.ops.push({ kind: "create", table, ...blueprint.build() });
		return this;
	}
	/** Changes an existing table: add, drop or rename columns and indexes. */
	table(table: string, define: (t: Blueprint) => void): this {
		const blueprint = new Blueprint(table);
		define(blueprint);
		this.ops.push({ kind: "alter", table, ...blueprint.build() });
		return this;
	}
	drop(table: string): this {
		this.ops.push({ kind: "drop", table, ifExists: false });
		return this;
	}
	dropIfExists(table: string): this {
		this.ops.push({ kind: "drop", table, ifExists: true });
		return this;
	}
	rename(from: string, to: string): this {
		this.ops.push({ kind: "rename", from, to });
		return this;
	}
	/**
	 * SQL run as written, on every dialect. The schema snapshot doesn't see
	 * it, so Models and `.sql` queries can't rely on what it creates.
	 */
	raw(sql: string): this {
		this.ops.push({ kind: "raw", sql });
		return this;
	}
	/** Steps for one dialect only: `schema.on("postgres", (s) => s.raw("CREATE EXTENSION ..."))`. */
	on(dialect: Dialect, define: (schema: SchemaBuilder) => void): this {
		const inner = new SchemaBuilder();
		define(inner);
		this.ops.push({ kind: "on", dialect, ops: inner.ops });
		return this;
	}
}

export const MIGRATION: unique symbol = Symbol.for("spacefn/migration") as never;

/** A migration file's default export: the steps it records, in order. */
export interface Migration {
	readonly [MIGRATION]: true;
	readonly ops: readonly SchemaOp[];
	/** `false` when its steps run one by one, outside a transaction. */
	readonly transaction?: false | undefined;
}

export interface MigrationOptions {
	/**
	 * `false` runs the steps one by one, outside a transaction, for what the
	 * database refuses inside one, such as Postgres' `CREATE INDEX CONCURRENTLY`.
	 * A step that fails then leaves the ones before it applied: keep such a
	 * migration to one step, or make each safe to run again (`IF NOT EXISTS`).
	 */
	readonly transaction?: false;
}

export const isMigration = (value: unknown): value is Migration =>
	typeof value === "object" && value !== null && MIGRATION in value;

export const Migration = {
	/**
	 * ```ts
	 * // database/platform/migrations/2026_12_04_120000_create_shops.ts
	 * export default Migration.make((schema) =>
	 * 	schema.create("shops", (t) => {
	 * 		t.id();
	 * 		t.string("slug").unique();
	 * 		t.timestamps();
	 * 	}),
	 * );
	 * ```
	 *
	 * Migrations are forward-only: to undo one, write the next. Each runs in a
	 * transaction, unless its options say `{ transaction: false }`.
	 */
	make: (define: (schema: SchemaBuilder) => unknown, options: MigrationOptions = {}): Migration => {
		const schema = new SchemaBuilder();
		define(schema);
		return {
			[MIGRATION]: true,
			ops: schema.ops,
			...(options.transaction === false ? { transaction: false } : {}),
		};
	},
};
