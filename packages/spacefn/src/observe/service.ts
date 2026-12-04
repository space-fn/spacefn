// The Observe App's settings, Database and Telemetry store, as one service.
import { Context, type Redacted } from "effect";

import type { DbConnection } from "../db/connection.ts";
import type { ObserveAccess, ObserveInfo } from "./resource.ts";
import type { Store } from "./store.ts";

/** Observe's settings and Database, for its routes and Queries. */
export class ObserveRuntime extends Context.Service<
	ObserveRuntime,
	{
		readonly info: ObserveInfo;
		readonly access: ObserveAccess | undefined;
		readonly connection: DbConnection;
		readonly store: Store;
		/** The token, when Observe has one: Apps send it, the dashboard asks for it. */
		readonly token: Redacted.Redacted<string> | undefined;
		/** In `space dev`: raw data unsampled, Mail previews shown. */
		readonly dev: boolean;
		readonly platform: string;
	}
>()("spacefn/observe/ObserveRuntime") {}
