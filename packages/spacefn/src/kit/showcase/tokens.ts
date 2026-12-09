/** The Theme's tokens that the showcase shows and its editor can write, by group. */
export const COLOUR_GROUPS = [
	{
		title: "Surfaces",
		tokens: [
			"background",
			"foreground",
			"card",
			"card-foreground",
			"popover",
			"popover-foreground",
			"muted",
			"muted-foreground",
		],
	},
	{
		title: "Brand and state",
		tokens: [
			"primary",
			"primary-foreground",
			"secondary",
			"secondary-foreground",
			"accent",
			"accent-foreground",
			"destructive",
			"border",
			"input",
			"ring",
		],
	},
	{ title: "Charts", tokens: ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] },
	{
		title: "Sidebar",
		tokens: [
			"sidebar",
			"sidebar-foreground",
			"sidebar-primary",
			"sidebar-primary-foreground",
			"sidebar-accent",
			"sidebar-accent-foreground",
			"sidebar-border",
			"sidebar-ring",
		],
	},
	{
		title: "Docs",
		tokens: [
			"docs-text",
			"docs-accent",
			"docs-accent-soft",
			"docs-note",
			"docs-tip",
			"docs-important",
			"docs-warning",
			"docs-caution",
			"docs-diagram-canvas",
		],
	},
] as const;

/** Every token the editor may write into `theme.css`. */
export const THEME_TOKENS: ReadonlySet<string> = new Set([
	...COLOUR_GROUPS.flatMap((group) => group.tokens),
	"radius",
	"spacing",
	"font-sans",
	"font-serif",
	"font-mono",
	"shadow-sm",
	"shadow-md",
	"shadow-lg",
	"tracking-normal",
]);
