// The dashboard's screens, in the order of its navigation. Each has an access key:
// Alt+key (Ctrl+Option+key on a Mac) opens it.

export interface Screen {
	readonly path: string;
	readonly label: string;
	readonly key: string;
	/** Shown only in `space dev`. */
	readonly devOnly?: boolean;
}

export const screens: readonly Screen[] = [
	{ path: "/", label: "Overview", key: "o" },
	{ path: "/requests", label: "Requests", key: "r" },
	{ path: "/exceptions", label: "Exceptions", key: "e" },
	{ path: "/queries", label: "Queries", key: "q" },
	{ path: "/jobs", label: "Jobs", key: "j" },
	{ path: "/schedule", label: "Schedule", key: "s" },
	{ path: "/logs", label: "Logs", key: "l" },
	{ path: "/metrics", label: "Metrics", key: "t" },
	{ path: "/mail", label: "Mail", key: "m", devOnly: true },
	// Features (phase 10) goes here.
];

/** How far back a screen looks, in hours. */
export const windows = [
	{ hours: 1, label: "1h" },
	{ hours: 6, label: "6h" },
	{ hours: 24, label: "24h" },
	{ hours: 24 * 7, label: "7d" },
] as const;
