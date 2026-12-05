/**
 * The Translations of the Page being drawn. The Page sets them before its
 * view runs, so a module's `t` from `Lang.load`, and the Kit's words, read
 * them. Views draw synchronously, so a render never sees another's; the
 * server clears them once a Page is drawn.
 */

/** A Locale's Translations, by `namespace.key`, its fallbacks merged in. */
export type Messages = Readonly<Record<string, string>>;

/** A Locale and its loaded Translations, as a Page draws with them. */
export interface LoadedLang {
	readonly locale: string;
	readonly messages: Messages;
}

const NONE: LoadedLang = { locale: "", messages: {} };

let active: LoadedLang = NONE;

export const setActiveLang = (lang: LoadedLang): void => {
	active = lang;
};

/** Back to no Translations, once a Page is drawn on the server. */
export const clearActiveLang = (): void => {
	active = NONE;
};

export const activeLang = (): LoadedLang => active;
