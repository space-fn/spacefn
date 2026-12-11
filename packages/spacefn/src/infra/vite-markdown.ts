/**
 * `import page from "./about.md"`: the file rendered when building, by spacefn-docs'
 * `renderMarkdown`, into `{ html, toc, frontmatter, title }`. Only that data ships;
 * Shiki and the docs stay in the build. An edit reloads like any server file.
 */
import { formatSpaceError, SpaceError } from "spacefn/internal/runtime";
import type { Plugin } from "vite";

import { DOCS_PACKAGE, type DocsModule, installDocs, loadDocs } from "./docs.ts";

/** What a `.md` module exports, as `src/md.d.ts` types it. */
export const markdownModule = async (
	source: string,
	render: DocsModule["renderMarkdown"],
): Promise<string> => {
	const { html, toc, frontmatter, title } = await render(source);
	return `export default ${JSON.stringify({ html, toc, frontmatter, title })};\n`;
};

export const markdown = (app: { readonly root: string }): Plugin => {
	let docs: Promise<DocsModule | undefined> | undefined;
	return {
		name: "spacefn:markdown",
		transform: {
			// `?raw`, `?url` and the like keep Vite's meaning.
			filter: { id: /\.md$/ },
			handler: async (source, id) => {
				const loaded = await (docs ??= loadDocs(app.root));
				if (!loaded)
					throw new Error(
						formatSpaceError(
							new SpaceError({
								code: "MARKDOWN_NEEDS_DOCS",
								message: `Importing a .md file renders it with ${DOCS_PACKAGE}, which isn't installed`,
								hint: `Add it with ${installDocs(app.root)}`,
								file: id,
							}),
						),
					);
				return { code: await markdownModule(source, loaded.renderMarkdown), map: null };
			},
		},
	};
};
