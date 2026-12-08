/**
 * The `/__space/i18n` page `space dev` serves: each Locale's keys that the
 * default Locale has and it lacks, with a box to translate each one in place.
 * Saving writes the App's Lang file.
 */
import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { spaceDocument, type SpaceUrls } from "./home.ts";

/** Where `space dev` lists missing Translations, and where its page saves them. */
export const I18N_PATH = "/__space/i18n";

/** A key one Locale lacks, with the default Locale's text to translate. */
export interface LangGap {
	readonly locale: string;
	readonly namespace: string;
	readonly key: string;
	readonly source: string;
}

export interface I18nPageData {
	/** The App's Lang folder, such as `app/lang`. */
	readonly dir: string;
	readonly defaultLocale: string;
	/** Every Locale but the default. */
	readonly locales: ReadonlyArray<string>;
	readonly gaps: ReadonlyArray<LangGap>;
}

const STYLE = `
.space-i18n-locale { display: grid; gap: 0.75rem; }
.space-i18n-locale h2 { margin: 0; font-size: 1.125rem; font-weight: 600; display: flex; gap: 0.5rem; align-items: center; }
.space-i18n-row { display: grid; gap: 0.375rem; padding-block: 0.75rem; border-block-start: 1px solid var(--border); }
.space-i18n-row p { margin: 0; color: var(--muted-foreground); }
.space-i18n-edit { display: flex; gap: 0.5rem; }
.space-i18n-edit .ui-input { flex: 1; }
.space-i18n-error { color: var(--destructive); font-size: 0.875rem; }
`;

const SCRIPT = `
document.addEventListener("submit", async (event) => {
	const form = event.target.closest?.(".space-i18n-row");
	if (!form) return;
	event.preventDefault();
	const error = form.querySelector(".space-i18n-error");
	error.textContent = "";
	const res = await fetch(${JSON.stringify(I18N_PATH)}, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ ...form.dataset, text: form.elements.text.value }),
	}).catch(() => undefined);
	if (!res?.ok) {
		error.textContent = (await res?.json().catch(() => undefined))?.error ?? "Couldn't save.";
		return;
	}
	const locale = form.closest(".space-i18n-locale");
	form.remove();
	const count = locale.querySelectorAll(".space-i18n-row").length;
	locale.querySelector(".space-i18n-count").textContent = count === 0 ? "Complete" : count + " missing";
});
`;

const row = (gap: LangGap) =>
	html`<form
		class="space-i18n-row"
		data-locale="${gap.locale}"
		data-namespace="${gap.namespace}"
		data-key="${gap.key}"
	>
		<label for="${`${gap.locale}-${gap.namespace}-${gap.key}`}"
			><code>${gap.namespace}.${gap.key}</code></label
		>
		<p>${gap.source}</p>
		<div class="space-i18n-edit">
			<input
				class="ui-input"
				name="text"
				id="${`${gap.locale}-${gap.namespace}-${gap.key}`}"
				required
				autocomplete="off"
			/>
			${Ui.button({ type: "submit" }, "Save")}
		</div>
		<p class="space-i18n-error" role="alert"></p>
	</form>`;

const locale = (data: I18nPageData, name: string) => {
	const gaps = data.gaps.filter((gap) => gap.locale === name);
	return html`<section class="space-i18n-locale">
		<h2>
			<code>${name}</code>
			${Ui.badge(
				{ variant: "secondary" },
				html`<span class="space-i18n-count"
					>${gaps.length === 0 ? "Complete" : `${gaps.length} missing`}</span
				>`,
			)}
		</h2>
		<div>${gaps.map(row)}</div>
	</section>`;
};

/** The `/__space/i18n` page. */
export const i18nPage = (urls: SpaceUrls, data: I18nPageData | undefined) =>
	spaceDocument({
		urls,
		title: "Translations",
		intro: data
			? html`Keys each Locale lacks that <code>${data.dir}/${data.defaultLocale}/</code> has. Saving
					writes the Lang file.`
			: html`This App has no Lang files.`,
		style: STYLE,
		script: SCRIPT,
		body:
			data && data.locales.length > 0
				? html`${data.locales.map((name) => locale(data, name))}`
				: html`<p>Add a Locale with <code>space locale:add fr</code>, then translate it here.</p>`,
	});
