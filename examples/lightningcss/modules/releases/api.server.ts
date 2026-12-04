// What the page's Queries run on the server. The browser calls them over RPC.
import { Api } from "spacefn";

import * as Releases from "./releases.ts";

export default Api.handle({ ListReleases: () => Releases.list });
