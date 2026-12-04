import type { ColumnType, Dialect, ForeignKey, IndexDef, SchemaOp } from "./blueprint.ts";

/** A column's portable type in the snapshot: `id` becomes an auto-incrementing `bigInteger`. */
export type SnapshotType = Exclude<ColumnType, "id">;

export interface SnapshotColumn {
	readonly name: string;
	readonly type: SnapshotType;
	readonly nullable: boolean;
	/** Whether an insert may leave it out: it has a default or is generated. */
	readonly hasDefault: boolean;
	readonly autoIncrement: boolean;
}

export interface SnapshotTable {
	readonly columns: readonly SnapshotColumn[];
	readonly primaryKey: readonly string[];
	readonly indexes: readonly IndexDef[];
	readonly foreignKeys: readonly ForeignKey[];
}

/**
 * A database's schema as its migrations leave it, replayed from the schema
 * builder's steps. `schema.raw(...)` isn't in it.
 */
export interface SchemaSnapshot {
	readonly dialect: Dialect;
	readonly tables: Readonly<Record<string, SnapshotTable>>;
}

/** A migration that doesn't fit the schema before it, e.g. altering a table that isn't there. */
export class SnapshotError extends Error {
	readonly code = "MIGRATION_SCHEMA";
}

type Table = {
	columns: SnapshotColumn[];
	primaryKey: string[];
	indexes: IndexDef[];
	foreignKeys: ForeignKey[];
};

const apply = (tables: Map<string, Table>, dialect: Dialect, op: SchemaOp, where: string) => {
	const fail = (message: string): never => {
		throw new SnapshotError(`${where}: ${message}`);
	};
	const get = (name: string) => tables.get(name) ?? fail(`table ${name} doesn't exist`);
	switch (op.kind) {
		case "create":
		case "alter": {
			if (op.kind === "create" && tables.has(op.table)) fail(`table ${op.table} already exists`);
			const table: Table =
				op.kind === "create"
					? { columns: [], primaryKey: [], indexes: [], foreignKeys: [] }
					: get(op.table);
			const has = (name: string) => table.columns.some((c) => c.name === name);
			for (const { from, to } of op.rename) {
				const index = table.columns.findIndex((c) => c.name === from);
				if (index < 0) fail(`column ${op.table}.${from} doesn't exist`);
				if (has(to)) fail(`column ${op.table}.${to} already exists`);
				table.columns[index] = { ...table.columns[index]!, name: to };
				const rename = (cols: readonly string[]) => cols.map((c) => (c === from ? to : c));
				table.primaryKey = rename(table.primaryKey);
				table.indexes = table.indexes.map((i) => ({ ...i, columns: rename(i.columns) }));
				table.foreignKeys = table.foreignKeys.map((k) => ({ ...k, columns: rename(k.columns) }));
			}
			for (const column of op.add) {
				if (has(column.name)) fail(`column ${op.table}.${column.name} already exists`);
				const id = column.type === "id";
				table.columns.push({
					name: column.name,
					type: id ? "bigInteger" : column.type,
					nullable: column.nullable,
					hasDefault: id || column.default !== undefined || column.nullable,
					autoIncrement: id,
				});
				if (id || (column.primary && !op.primary)) table.primaryKey.push(column.name);
			}
			if (op.primary) table.primaryKey = [...op.primary];
			for (const name of op.dropIndexes) {
				if (!table.indexes.some((i) => i.name === name))
					fail(`index ${name} doesn't exist on ${op.table}`);
				table.indexes = table.indexes.filter((i) => i.name !== name);
			}
			for (const index of op.indexes) {
				for (const column of index.columns)
					if (!has(column)) fail(`index ${index.name} names the missing column ${column}`);
				if (table.indexes.some((i) => i.name === index.name))
					fail(`index ${index.name} already exists`);
				table.indexes.push(index);
			}
			for (const key of op.foreign) {
				const target = key.table === op.table ? table : get(key.table);
				for (const column of key.references)
					if (!target.columns.some((c) => c.name === column))
						fail(`foreign key to the missing column ${key.table}.${column}`);
				table.foreignKeys.push(key);
			}
			for (const name of op.drop) {
				if (!has(name)) fail(`column ${op.table}.${name} doesn't exist`);
				table.columns = table.columns.filter((c) => c.name !== name);
				table.indexes = table.indexes.filter((i) => !i.columns.includes(name));
				table.foreignKeys = table.foreignKeys.filter((k) => !k.columns.includes(name));
			}
			tables.set(op.table, table);
			return;
		}
		case "drop":
			if (!tables.delete(op.table) && !op.ifExists) fail(`table ${op.table} doesn't exist`);
			return;
		case "rename": {
			const table = get(op.from);
			if (tables.has(op.to)) fail(`table ${op.to} already exists`);
			tables.delete(op.from);
			tables.set(op.to, table);
			for (const other of tables.values())
				other.foreignKeys = other.foreignKeys.map((k) =>
					k.table === op.from ? { ...k, table: op.to } : k,
				);
			return;
		}
		case "raw":
			return;
		case "on":
			if (op.dialect === dialect) for (const inner of op.ops) apply(tables, dialect, inner, where);
			return;
	}
};

/**
 * Replays migrations, in order, into the schema they leave on `dialect`.
 * Throws a {@link SnapshotError} naming the migration that doesn't fit.
 */
export const replay = (
	migrations: readonly { readonly id: string; readonly ops: readonly SchemaOp[] }[],
	dialect: Dialect,
): SchemaSnapshot => {
	const tables = new Map<string, Table>();
	for (const migration of migrations)
		for (const op of migration.ops) apply(tables, dialect, op, migration.id);
	return {
		dialect,
		tables: Object.fromEntries([...tables].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
	};
};
