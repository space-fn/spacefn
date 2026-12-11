/**
 * `spacefn/cloudflare`: deploy to Cloudflare from `infra/app.ts`. Each App is
 * a Worker, built by Vite; what runs inside it is `spacefn/cloudflare/runtime`.
 *
 * ```ts
 * import { App } from "spacefn";
 * import { Cloudflare, Stack } from "spacefn/cloudflare";
 * export default Stack.make("shop", { platform: Cloudflare, apps: [Web] });
 * ```
 */
export {
	Cloudflare,
	Stack,
	variables,
	type AppDefinition,
	type AppRequirements,
	type CloudflareDeployOptions,
	type CloudflareWaf,
	type DeployApp,
	type DeployBinding,
	type DeployClass,
	type DeployDatabase,
	type MissingResources,
	type Platform,
	type PlatformName,
	type PlatformRef,
	type RequirementsOf,
	type Size,
	type StackOptions,
	type UnlistedResources,
	type Variable,
	type VariableList,
} from "../cloudflare.ts";
