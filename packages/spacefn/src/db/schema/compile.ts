import type {
	ColumnDef,
	ColumnDefault,
	Dialect,
	ForeignKey,
	IndexDef,
	SchemaOp,
	TableChanges,
} from "./blueprint.ts";

/** A migration step the dialect can't express, e.g. a foreign key added to an existing SQLite table. */
export class SchemaCompileError extends Error {
	readonly code = "MIGRATION_UNSUPPORTED";
}

const quote = (dialect: Dialect, name: string) =>
	dialect === "mysql" ? `\`${name.replaceAll("`", "``")}\`` : `"${name.replaceAll('"', '""')}"`;

const list = (dialect: Dialect, names: readonly string[]) =>
	names.map((name) => quote(dialect, name)).join(", ");

const typeSql = (dialect: Dialect, column: ColumnDef): string => {
	const decimal = `(${column.precision ?? 8}, ${column.scale ?? 2})`;
	switch (dialect) {
		case "sqlite":
			switch (column.type) {
				case "id":
				case "integer":
				case "bigInteger":
				case "boolean":
					return "INTEGER";
				case "float":
					return "REAL";
				case "decimal":
					return "NUMERIC";
				case "binary":
					return "BLOB";
				default:
					return "TEXT";
			}
		case "postgres":
			switch (column.type) {
				case "id":
					return "BIGSERIAL";
				case "integer":
					return "INTEGER";
				case "bigInteger":
					return "BIGINT";
				case "float":
					return "DOUBLE PRECISION";
				case "decimal":
					return `NUMERIC${decimal}`;
				case "string":
					return `VARCHAR(${column.length ?? 255})`;
				case "text":
					return "TEXT";
				case "boolean":
					return "BOOLEAN";
				case "date":
					return "DATE";
				case "dateTime":
					return "TIMESTAMP(3) WITH TIME ZONE";
				case "json":
					return "JSONB";
				case "binary":
					return "BYTEA";
				case "uuid":
					return "UUID";
			}
		case "mysql":
			switch (column.type) {
				case "id":
				case "bigInteger":
					return "BIGINT UNSIGNED";
				case "integer":
					return "INT";
				case "float":
					return "DOUBLE";
				case "decimal":
					return `DECIMAL${decimal}`;
				case "string":
					return `VARCHAR(${column.length ?? 255})`;
				case "text":
					return "TEXT";
				case "boolean":
					return "TINYINT(1)";
				case "date":
					return "DATE";
				case "dateTime":
					return "DATETIME(3)";
				case "json":
					return "JSON";
				case "binary":
					return "BLOB";
				case "uuid":
					return "CHAR(36)";
			}
	}
};

/** The insert time, as each dialect stores a `dateTime`. SQLite keeps ISO 8601 text. */
const NOW: Record<Dialect, string> = {
	sqlite: "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
	postgres: "CURRENT_TIMESTAMP",
	mysql: "CURRENT_TIMESTAMP(3)",
};

const defaultSql = (dialect: Dialect, value: ColumnDefault): string => {
	if (value.kind === "now") return NOW[dialect];
	const v = value.value;
	if (v === null) return "NULL";
	if (typeof v === "boolean")
		return dialect === "postgres" ? String(v).toUpperCase() : v ? "1" : "0";
	if (typeof v === "number") return String(v);
	return `'${v.replaceAll("'", "''")}'`;
};

const columnSql = (dialect: Dialect, column: ColumnDef, inlinePrimary: boolean): string => {
	const parts = [quote(dialect, column.name), typeSql(dialect, column)];
	if (column.type === "id") {
		if (dialect === "sqlite") parts.push("PRIMARY KEY AUTOINCREMENT");
		else if (dialect === "mysql") parts.push("AUTO_INCREMENT PRIMARY KEY");
		else parts.push("PRIMARY KEY");
	} else if (column.primary && inlinePrimary) parts.push("PRIMARY KEY");
	parts.push(column.nullable ? "NULL" : "NOT NULL");
	if (column.default) parts.push(`DEFAULT ${defaultSql(dialect, column.default)}`);
	return parts.join(" ");
};

const action = (key: ForeignKey) =>
	[
		key.onDelete ? ` ON DELETE ${key.onDelete.toUpperCase()}` : "",
		key.onUpdate ? ` ON UPDATE ${key.onUpdate.toUpperCase()}` : "",
	].join("");

const foreignSql = (dialect: Dialect, key: ForeignKey) =>
	`FOREIGN KEY (${list(dialect, key.columns)}) REFERENCES ${quote(dialect, key.table)} (${list(dialect, key.references)})${action(key)}`;

const indexSql = (dialect: Dialect, table: string, index: IndexDef) =>
	`CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${quote(dialect, index.name)} ON ${quote(dialect, table)} (${list(dialect, index.columns)})`;

const primaryColumns = (changes: TableChanges) =>
	changes.primary ?? changes.add.filter((c) => c.primary && c.type !== "id").map((c) => c.name);

const createSql = (dialect: Dialect, table: string, changes: TableChanges): string[] => {
	const primary = primaryColumns(changes);
	const hasId = changes.add.some((c) => c.type === "id");
	if (hasId && primary.length > 0)
		throw new SchemaCompileError(
			`Table ${table} has both an id() and another primary key (${primary.join(", ")})`,
		);
	const inline = primary.length === 1 && !changes.primary;
	const lines = changes.add.map((c) => columnSql(dialect, c, inline));
	if (primary.length > 0 && !inline) lines.push(`PRIMARY KEY (${list(dialect, primary)})`);
	for (const key of changes.foreign) lines.push(foreignSql(dialect, key));
	return [
		`CREATE TABLE ${quote(dialect, table)} (\n\t${lines.join(",\n\t")}\n)`,
		...changes.indexes.map((index) => indexSql(dialect, table, index)),
	];
};

const alterSql = (dialect: Dialect, table: string, changes: TableChanges): string[] => {
	const t = quote(dialect, table);
	const statements: string[] = [];
	if (changes.primary)
		throw new SchemaCompileError(`Can't change the primary key of ${table} in a migration`);
	for (const { from, to } of changes.rename)
		statements.push(
			`ALTER TABLE ${t} RENAME COLUMN ${quote(dialect, from)} TO ${quote(dialect, to)}`,
		);
	for (const column of changes.add) {
		if (column.type === "id" || column.primary)
			throw new SchemaCompileError(`Can't add the primary key ${column.name} to ${table}`);
		if (dialect === "sqlite" && !column.nullable && !column.default)
			throw new SchemaCompileError(
				`SQLite can't add the NOT NULL column ${table}.${column.name} without a default: make it .nullable() or give it a .default(...)`,
			);
		if (dialect === "sqlite" && column.default?.kind === "now")
			throw new SchemaCompileError(
				`SQLite can't add ${table}.${column.name} with useCurrent() to an existing table: make it .nullable()`,
			);
		const reference =
			dialect === "sqlite" && column.references
				? ` REFERENCES ${quote(dialect, column.references.table)} (${list(dialect, column.references.references)})${action({ columns: [column.name], ...column.references })}`
				: "";
		statements.push(`ALTER TABLE ${t} ADD COLUMN ${columnSql(dialect, column, false)}${reference}`);
	}
	const added = new Set(changes.add.map((c) => c.name));
	for (const key of changes.foreign) {
		if (dialect === "sqlite") {
			if (key.columns.length === 1 && added.has(key.columns[0]!)) continue;
			throw new SchemaCompileError(
				`SQLite can't add a foreign key to the existing table ${table}: create a new table instead`,
			);
		}
		statements.push(
			`ALTER TABLE ${t} ADD CONSTRAINT ${quote(dialect, `${table}_${key.columns.join("_")}_foreign`)} ${foreignSql(dialect, key)}`,
		);
	}
	for (const name of changes.dropIndexes)
		statements.push(
			dialect === "mysql"
				? `DROP INDEX ${quote(dialect, name)} ON ${t}`
				: `DROP INDEX ${quote(dialect, name)}`,
		);
	for (const index of changes.indexes) statements.push(indexSql(dialect, table, index));
	for (const name of changes.drop)
		statements.push(`ALTER TABLE ${t} DROP COLUMN ${quote(dialect, name)}`);
	return statements;
};

const opSql = (dialect: Dialect, op: SchemaOp): string[] => {
	switch (op.kind) {
		case "create":
			return createSql(dialect, op.table, op);
		case "alter":
			return alterSql(dialect, op.table, op);
		case "drop":
			return [`DROP TABLE ${op.ifExists ? "IF EXISTS " : ""}${quote(dialect, op.table)}`];
		case "rename":
			return [
				dialect === "mysql"
					? `RENAME TABLE ${quote(dialect, op.from)} TO ${quote(dialect, op.to)}`
					: `ALTER TABLE ${quote(dialect, op.from)} RENAME TO ${quote(dialect, op.to)}`,
			];
		case "raw":
			return [op.sql.trim().replace(/;$/, "")];
		case "on":
			return op.dialect === dialect ? op.ops.flatMap((inner) => opSql(dialect, inner)) : [];
	}
};

/** The SQL statements a migration's steps run on `dialect`, in order, without trailing `;`. */
export const compileOps = (ops: readonly SchemaOp[], dialect: Dialect): string[] =>
	ops.flatMap((op) => opSql(dialect, op));

/** The statements as one script, as the ledger checksums it and `--pretend` prints it. */
export const compileScript = (ops: readonly SchemaOp[], dialect: Dialect): string =>
	compileOps(ops, dialect)
		.map((statement) => `${statement};`)
		.join("\n");
