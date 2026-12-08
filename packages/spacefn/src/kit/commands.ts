/**
 * The names of the Commands the Kit declares. They are reserved: an App's
 * `Command.make` with one of them is a type error, and throws if forced.
 */
export const KitCommand = {
	ApplyScheme: "ApplyScheme",
} as const;

export type KitCommandName = (typeof KitCommand)[keyof typeof KitCommand];

const reserved: ReadonlySet<string> = new Set(Object.values(KitCommand));

export const isKitCommandName = (name: string): name is KitCommandName => reserved.has(name);
