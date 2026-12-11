// Docs sites: a folder of Markdown an App serves with spacefn's docs reader.
// `space gen` renders it into `.space/` (spacefn-docs stays a dev dependency); the route serves what it wrote.
import { Context, Effect, Layer } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { NotFound, SpaceError } from "./http/errors.ts";
import { Endpoint } from "./http/route.ts";
import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "./resource.ts";

export interface DocsOptions {
	/** The folder of Markdown, from the app root, e.g. `docs`. */
	readonly dir: string;
	/** The name in the header and the tab title. Default the site's name. */
	readonly title?: string;
	/** The header's logo, a URL such as `/logo.svg`. */
	readonly logo?: string;
	/** The image a link to a page shows when shared, a URL such as `/og.png`. */
	readonly image?: string;
	/** Each page's "Edit this page" link, from its file's path from the app root. */
	readonly edit?: (file: string) => string;
	/** Serve `<base>sitemap.xml`, every page at the request's origin. */
	readonly sitemap?: boolean;
	/** Serve `<base>llms.txt`, every page's Markdown with its description. */
	readonly llms?: boolean;
}

export interface DocsInfo<Name extends string = string>
	extends ResourceInfo<"docs", Name>, Omit<DocsOptions, "title"> {
	readonly title: string;
}

/** One file of a rendered Docs site. */
export interface DocsFile {
	readonly type: string;
	readonly body: string;
}

/** What `space gen` writes for a Docs site, by URL path: its pages, their Markdown, search and `llms.txt`. */
export interface DocsBundle {
	readonly base: string;
	readonly files: Readonly<Record<string, DocsFile>>;
	/** The pages `sitemap.xml` lists, when `sitemap` is on. */
	readonly sitemap?: readonly string[];
}

export const DOCS = "~spacefn/docs";

/** Stands for the request's origin in a page's canonical and social links, filled in when it is served. */
export const DOCS_ORIGIN = "%DOCS_ORIGIN%";

/** A **Docs site**: list it in the App's `uses` and mount `.route` with a route file. */
export interface DocsSite<Name extends string = string> extends Resource<DocsInfo<Name>> {
	/**
	 * Serves the site under the route file's folder:
	 * `app/routes/docs/[[...path]].ts` with `export default Handbook.route`.
	 */
	readonly route: Endpoint<ResourceId<`docs:${Name}`> | HttpServerRequest.HttpServerRequest>;
	readonly [DOCS]: {
		/** Its rendered files, from the generated module the manifest lists. */
		readonly layer: (bundle: DocsBundle) => Layer.Layer<ResourceId<`docs:${Name}`>>;
	};
}

const NAME = /^[a-z][a-z0-9-]*$/;

const xmlEscape = (text: string) => text.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** `sitemap.xml` for `paths`, at `origin`. */
export const sitemapXml = (origin: string, paths: readonly string[]): string =>
	[
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...paths.map((path) => `<url><loc>${xmlEscape(origin + path)}</loc></url>`),
		"</urlset>",
		"",
	].join("\n");

/** The file at `pathname`, a trailing slash aside, else `sitemap.xml` when the site has one. */
export const docsFile = (
	bundle: DocsBundle,
	pathname: string,
	origin: string,
): DocsFile | undefined => {
	const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
	const file = bundle.files[path] ?? bundle.files[`${path}/`];
	if (file?.type.startsWith("text/html"))
		return { ...file, body: file.body.replaceAll(DOCS_ORIGIN, origin) };
	if (file) return file;
	if (bundle.sitemap && path === `${bundle.base}sitemap.xml`)
		return { type: "application/xml", body: sitemapXml(origin, bundle.sitemap) };
	return undefined;
};

export const Docs = {
	/**
	 * ```ts
	 * // infra/docs.ts
	 * export const Handbook = Docs.make("handbook", { dir: "docs", sitemap: true });
	 * // app/routes/docs/[[...path]].ts
	 * export default Handbook.route;
	 * ```
	 */
	make: <const Name extends string>(name: Name, options: DocsOptions): DocsSite<Name> => {
		if (!NAME.test(name))
			throw new SpaceError({
				code: "NAME_INVALID",
				message: `Docs "${name}" is not a valid name`,
				hint: "Use lowercase letters, digits and -, starting with a letter (e.g. handbook).",
			});
		const service = Context.Service<ResourceId<`docs:${Name}`>, DocsBundle>(`spacefn/docs/${name}`);
		const route = Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.gen(function* () {
				const bundle = yield* service;
				const request = yield* HttpServerRequest.HttpServerRequest;
				const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
				const file = docsFile(bundle, decodeURIComponent(url.pathname), url.origin);
				if (!file) return yield* new NotFound({});
				return HttpServerResponse.text(file.body, { contentType: file.type });
			}),
		);
		const { title, ...rest } = options;
		return {
			[INFRA]: resourceInfo("docs", name, { ...rest, title: title ?? name }),
			route,
			[DOCS]: { layer: (bundle) => Layer.succeed(service, bundle) },
		};
	},
} as const;
