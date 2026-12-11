import type { AppPlan } from "./plan.ts";
import { renderDb } from "./render-db.ts";
import {
	renderAppRequirements,
	renderAssetTypes,
	renderEntries,
	renderInfra,
	renderObserveEntry,
	renderViteConfig,
} from "./render-entries.ts";
import { renderLang, renderTranslationRegistry } from "./render-lang.ts";
import { renderApiRegistry, renderManifest, renderRegister } from "./render-manifest.ts";
import { renderUi } from "./render-ui.ts";

/** One App's generated files, keyed by their path inside its `.space/` folder. */
const renderOne = (plan: AppPlan): Record<string, string> => ({
	"manifest.ts": renderManifest(plan),
	...Object.fromEntries(plan.db.map((db) => [`db/${db.name}.ts`, renderDb(db, plan.out)])),
	...renderUi(plan),
	...renderLang(plan),
	...renderEntries(plan),
	...renderObserveEntry(plan),
	"infra.json": renderInfra(plan),
	"assets.d.ts": renderAssetTypes(plan),
	"vite.config.ts": renderViteConfig(plan),
});

/** Every generated file of the Stack's Apps, keyed by its path inside `.space/`. */
export const renderApp = (plans: readonly AppPlan[]): Record<string, string> => ({
	...Object.fromEntries(
		plans.flatMap((plan) =>
			Object.entries(renderOne(plan)).map(([file, source]) => [
				plan.out ? `${plan.out}/${file}` : file,
				source,
			]),
		),
	),
	"apps.d.ts": renderAppRequirements(plans),
	"api.d.ts": renderApiRegistry(plans),
	"lang.d.ts": renderTranslationRegistry(plans),
	"register.d.ts": renderRegister(plans),
});
