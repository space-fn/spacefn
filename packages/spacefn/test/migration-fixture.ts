// A migration file's source for tests that write an app to a temp folder.
import { fileURLToPath } from "node:url";

const SCHEMA = fileURLToPath(new URL("../src/sql/schema/index.ts", import.meta.url));

/** `database/<db>/migrations/<file>.ts` source running `body` on `schema`. */
export const migration = (body: string) =>
	`import { Migration } from ${JSON.stringify(SCHEMA)};\n\nexport default Migration.make((schema) => {\n\t${body}\n});\n`;
