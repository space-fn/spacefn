// usage: pnpm icons — rewrites names.ts from the installed lucide-static.
import { writeFile } from "node:fs/promises";

import { iconNamesModule } from "./sprite.ts";

await writeFile(new URL("../../kit/icons/names.ts", import.meta.url), await iconNamesModule());
