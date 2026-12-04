// What the page's queries run on the server. The browser calls them over RPC.
import { Layer } from "effect";

import { ListReleases } from "./api.ts";
import * as Releases from "./releases.ts";

export default Layer.mergeAll(ListReleases.toLayer(() => Releases.list));
