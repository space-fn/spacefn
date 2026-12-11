// Docs sites: which route file mounts each one an App lists, and what `space gen` writes for it,
// rendered by spacefn-docs, the app's dev dependency.
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";

import { Effect } from "effect";

import { DOCS_ORIGIN, type DocsBundle, type DocsFile, type DocsInfo } from "../docs.ts";
import { escapeHtml } from "../html.ts";
import { SpaceError } from "../http/errors.ts";
import type { AppPlan } from "./plan.ts";
import { GENERATED } from "./render-manifest.ts";
import { GENERATED_JSON } from "./write.ts";

export interface PlannedDocs {
	readonly info: DocsInfo;
	/** The route file that mounts it. */
	readonly file: string;
	/** Where it is served, from the route file's folder: `/docs/`, or `/`. */
	readonly base: string;
}

/** `export default Handbook.route`: the Docs site a route file mounts, by its export's name. */
const MOUNT = /export\s+default\s+([A-Za-z_$][\w$]*)\.route\b/;

const docsError = (code: string, message: string, hint: string, file?: string) =>
	new SpaceError({ code, message, hint, ...(file ? { file } : {}) });

/** Each Docs site the App lists, with the route file that mounts it. */
export const planDocs = Effect.fnUntraced(function* (
	root: string,
	plan: AppPlan,
): Effect.fn.Return<readonly PlannedDocs[], SpaceError> {
	const listed = plan.resources.filter((resource) => resource.info.kind === "docs");
	if (listed.length === 0) return [];
	const mounts = new Map<string, { file: string; path: string }[]>();
	for (const route of plan.routes) {
		const source = yield* Effect.promise(() =>
			readFile(join(root, route.file), "utf8").catch(() => ""),
		);
		const name = MOUNT.exec(source)?.[1];
		if (name) mounts.set(name, [...(mounts.get(name) ?? []), route]);
	}
	const docs: PlannedDocs[] = [];
	for (const { info, exportName } of listed) {
		const at = mounts.get(exportName) ?? [];
		const example = `${plan.dir}/routes/docs/[[...path]].ts`;
		if (at.length === 0)
			return yield* docsError(
				"DOCS_UNMOUNTED",
				`App ${plan.name} lists Docs "${info.name}" but no route file serves it`,
				`Add ${example}: export default ${exportName}.route`,
			);
		if (at.length > 1)
			return yield* docsError(
				"DOCS_MOUNTED_TWICE",
				`Docs "${info.name}" is served by ${at.map((route) => route.file).join(" and ")}`,
				"Keep one route file for it.",
				at[1]!.file,
			);
		const route = at[0]!;
		if (!route.path.endsWith("/*"))
			return yield* docsError(
				"DOCS_ROUTE",
				`${route.file} serves Docs "${info.name}", which needs a catch-all route`,
				`Name it [[...path]].ts, e.g. ${example}, so it serves the folder and every page under it.`,
				route.file,
			);
		docs.push({
			info: info as unknown as DocsInfo,
			file: route.file,
			base: route.path.slice(0, -1),
		});
	}
	return docs;
});

/** What spacefn uses of spacefn-docs' `renderSite`. */
interface RenderedSite {
	readonly pages: readonly {
		readonly path: string;
		readonly html: string;
		readonly markdown: string;
	}[];
	readonly assets: readonly (
		| { readonly name: string; readonly file: string }
		| { readonly name: string; readonly text: string }
	)[];
	readonly sitemap?: readonly string[];
	readonly llms?: string;
}

type RenderSite = (options: {
	readonly dir: string;
	readonly name: string;
	readonly base: string;
	readonly logo?: string;
	readonly head?: (page: { readonly path: string; readonly description: string }) => string;
	readonly theme?: string;
	readonly edit?: (file: string) => string;
	readonly sitemap?: boolean;
	readonly llms?: boolean;
}) => Promise<RenderedSite>;

/** A page's description, canonical link and social card, at the origin it is served from. */
export const seoHead =
	(info: Pick<DocsInfo, "title" | "image">) =>
	({ path, description }: { readonly path: string; readonly description: string }): string => {
		const url = escapeHtml(`${DOCS_ORIGIN}${path === "/" ? "" : path}`);
		const text = escapeHtml(description);
		const image = info.image
			? escapeHtml(info.image.startsWith("/") ? DOCS_ORIGIN + info.image : info.image)
			: undefined;
		return [
			`<meta name="description" content="${text}">`,
			`<link rel="canonical" href="${url}">`,
			`<meta property="og:type" content="website">`,
			`<meta property="og:site_name" content="${escapeHtml(info.title)}">`,
			`<meta property="og:url" content="${url}">`,
			`<meta property="og:description" content="${text}">`,
			...(image ? [`<meta property="og:image" content="${image}">`] : []),
			`<meta name="twitter:card" content="summary">`,
		].join("");
	};

const TYPES: Readonly<Record<string, string>> = {
	html: "text/html; charset=utf-8",
	md: "text/markdown; charset=utf-8",
	json: "application/json",
	txt: "text/plain; charset=utf-8",
};

const typed = (body: string, ext: keyof typeof TYPES): DocsFile => ({ type: TYPES[ext]!, body });

/** Where a page's Markdown is served, as spacefn-docs links it: `index.md` under the base for the home page. */
const markdownPath = (path: string, base: string) =>
	path === "/" || `${path}/` === base ? `${base}index.md` : `${path}.md`;

/** The bundle the route serves, and the files served as they are, by URL path. */
export const bundleOf = (
	site: RenderedSite,
	base: string,
): { readonly bundle: DocsBundle; readonly assets: Readonly<Record<string, string>> } => {
	const files: Record<string, DocsFile> = {};
	const assets: Record<string, string> = {};
	for (const page of site.pages) {
		files[page.path] = typed(page.html, "html");
		files[markdownPath(page.path, base)] = typed(page.markdown, "md");
	}
	for (const asset of site.assets)
		if ("text" in asset) files[`${base}_/${asset.name}`] = typed(asset.text, "json");
		else assets[`${base}_/${asset.name}`] = asset.file;
	if (site.llms !== undefined) files[`${base}llms.txt`] = typed(site.llms, "txt");
	return { bundle: { base, files, ...(site.sitemap ? { sitemap: site.sitemap } : {}) }, assets };
};

/** The App's `theme.css`, which the reader wears: its own folder's, else `app/theme.css`. */
const themeFile = (root: string, plan: AppPlan) =>
	[join(root, plan.dir, "theme.css"), join(root, "app", "theme.css")].find(existsSync);

/** Every file's path, size and time under `dir`, so a site renders again only when it changed. */
const stamp = async (dir: string) => {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	const files = await Promise.all(
		entries
			.filter((entry) => entry.isFile())
			.map(async (entry) => {
				const file = join(entry.parentPath, entry.name);
				const { size, mtimeMs } = await stat(file);
				return `${file}:${size}:${mtimeMs}`;
			}),
	);
	return files.sort().join("\n");
};

/** The last render of each site, by its `.space/` file: `space dev` renders again only what changed. */
const rendered = new Map<
	string,
	{ readonly key: string; readonly source: string; readonly assets: string }
>();

/**
 * `.space/<app>/docs/<name>.ts` for each Docs site the Apps list, and
 * `docs/assets.json`: the reader's styles and script, diagrams and the icons,
 * served as files rather than from the Worker.
 */
export const renderDocs = Effect.fnUntraced(function* (
	root: string,
	plans: readonly AppPlan[],
): Effect.fn.Return<Record<string, string>, SpaceError> {
	const out: Record<string, string> = {};
	let renderSite: RenderSite | undefined;
	for (const plan of plans) {
		if (!plan.docs?.length) continue;
		const prefix = plan.out ? `${plan.out}/` : "";
		const assets: Record<string, string> = {};
		for (const { info, base } of plan.docs) {
			const dir = join(root, info.dir);
			if (!existsSync(dir))
				return yield* docsError(
					"DOCS_DIR",
					`Docs "${info.name}" reads ${info.dir}/, which doesn't exist`,
					`Create ${info.dir}/ with Markdown files, or fix dir in Docs.make.`,
				);
			const theme = themeFile(root, plan);
			const themeText = theme ? yield* Effect.promise(() => readFile(theme, "utf8")) : undefined;
			const file = `${prefix}docs/${info.name}.ts`;
			const key = [
				base,
				JSON.stringify(info),
				themeText ?? "",
				yield* Effect.promise(() => stamp(dir)),
			].join("\0");
			let cached = rendered.get(file);
			if (cached?.key !== key) {
				renderSite ??= yield* loadRenderSite(root);
				const site = yield* Effect.tryPromise({
					try: () =>
						renderSite!({
							dir,
							name: info.title,
							base,
							...(info.logo ? { logo: info.logo } : {}),
							head: seoHead(info),
							...(themeText ? { theme: themeText } : {}),
							...(info.edit
								? { edit: (rel: string) => info.edit!(posix.join(info.dir, rel)) }
								: {}),
							...(info.sitemap ? { sitemap: true } : {}),
							...(info.llms ? { llms: true } : {}),
						}),
					catch: (cause) =>
						docsError(
							"DOCS_RENDER",
							`Docs "${info.name}" didn't render: ${cause instanceof Error ? cause.message : String(cause)}`,
							`Fix the Markdown in ${info.dir}/.`,
						),
				});
				const { bundle, assets: files } = bundleOf(site, base);
				cached = {
					key,
					source: `${GENERATED}\nexport default ${JSON.stringify(bundle)};\n`,
					assets: JSON.stringify(files),
				};
				rendered.set(file, cached);
			}
			out[file] = cached.source;
			Object.assign(assets, JSON.parse(cached.assets));
		}
		out[`${prefix}docs/assets.json`] =
			`{\n\t${GENERATED_JSON},\n\t"files": ${JSON.stringify(assets, null, "\t").replaceAll("\n", "\n\t")}\n}\n`;
	}
	return out;
});

/** spacefn-docs' `renderSite`, from the app's own install: a dev dependency, which renders while building. */
const loadRenderSite = (root: string) =>
	Effect.tryPromise({
		try: async () => {
			const entry = createRequire(join(root, "noop.js")).resolve("spacefn-docs");
			return ((await import(pathToFileURL(entry).href)) as { renderSite: RenderSite }).renderSite;
		},
		catch: () =>
			docsError(
				"DOCS_PACKAGE",
				"A Docs site needs spacefn-docs, which renders it while building",
				"Add spacefn-docs to the app's devDependencies, at spacefn's version.",
			),
	});
