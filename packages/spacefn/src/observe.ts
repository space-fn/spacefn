/**
 * `spacefn/observe`: the **Observe** dashboard, an App of your own Stack, and
 * the ClickHouse store it can write to. Declare them in `infra/observe.ts`.
 *
 * ```ts
 * import { Env } from "spacefn";
 * import { Observe } from "spacefn/observe";
 *
 * export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
 * ```
 */
export {
	ClickHouse,
	Observe,
	type ClickHouseInfo,
	type ClickHouseResource,
	type ObserveAccess,
	type ObserveInfo,
	type ObserveOptions,
} from "./observe/resource.ts";
