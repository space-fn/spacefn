/**
 * The Translations of the Page being drawn. The Page sets them before its
 * view runs, so a module's `t` from `Translation.load`, and the Kit's words, read
 * them.
 *
 * They are kept per render, not per process: a server draws many Pages at
 * once, and a component that draws late (its Query just answered) must still
 * find its own Page's, whatever was drawn in between. A server render has a
 * holder of its own and enters it around each of its views (see
 * `ownTranslations` in `http/ui.ts`); the browser, and code outside a
 * render, share one.
 */

/** A Locale's Translations, by `namespace.key`, its fallbacks merged in. */
export type Messages = Readonly<Record<string, string>>;

/** A Locale and its loaded Translations, as a Page draws with them. */
export interface LoadedLang {
	readonly locale: string;
	readonly messages: Messages;
}

/** What holds a render's Translations. */
export interface LangHolder {
	current: LoadedLang;
}

const NONE: LoadedLang = { locale: "", messages: {} };

/** A holder with no Translations yet: one per Page a server draws. */
export const makeLangHolder = (): LangHolder => ({ current: NONE });

const shared = makeLangHolder();

// Views draw synchronously, one at a time, so one variable says whose view is drawing.
let holder = shared;
let depth = 0;

/** A view of the render that owns `own` is about to draw. */
export const enterRender = (own: LangHolder): void => {
	depth++;
	holder = own;
};

/** That view has drawn. */
export const leaveRender = (): void => {
	if (--depth <= 0) endRender();
};

/** No view is drawing: back to the shared holder, also after a view that threw. */
export const endRender = (): void => {
	depth = 0;
	holder = shared;
};

export const setActiveLang = (lang: LoadedLang): void => {
	holder.current = lang;
};

/** Back to no Translations. */
export const clearActiveLang = (): void => {
	holder.current = NONE;
};

export const activeLang = (): LoadedLang => holder.current;
