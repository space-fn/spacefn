// `import page from "./about.md"`, rendered when building by spacefn's Vite plugin.
declare module "*.md" {
	const page: {
		/** The page as HTML, for the Kit's Prose. */
		readonly html: string;
		/** The `title:` in its frontmatter, else its first `# heading`. */
		readonly title: string | null;
		/** Its `##` and `###` headings, with the ids their HTML carries. */
		readonly toc: ReadonlyArray<{
			readonly depth: 2 | 3;
			readonly text: string;
			readonly id: string;
		}>;
		/** The `key: value` lines between `---` fences at its top. */
		readonly frontmatter: Readonly<Record<string, string>>;
	};
	export default page;
}
