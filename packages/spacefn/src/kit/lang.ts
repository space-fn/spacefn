/**
 * The Kit's own words, the `kit` Namespace: English here, translated by the
 * App's `lang/<locale>/kit.json` (`space locale:add` writes one to translate).
 * Kit draws them in the Page's Locale, and its dates and numbers too.
 */
import { activeLang } from "../lang/active.ts";

export const KIT_MESSAGES = {
	"attachment.failed": "Couldn't upload",
	"attachment.uploading": "Uploading…",
	"auth.confirmPassword": "Confirm password",
	"auth.createAccount": "Create account",
	"auth.createAnAccount": "Create an account",
	"auth.email": "Email",
	"auth.emailLink": "Email me a sign-in link",
	"auth.forgotPassword": "Forgot password?",
	"auth.linkSent": "Check your email: we sent you a link to sign in.",
	"auth.name": "Name",
	"auth.or": "or",
	"auth.password": "Password",
	"auth.rememberMe": "Remember me",
	"auth.signIn": "Sign in",
	"banner.dismiss": "Dismiss",
	"breadcrumb.label": "Breadcrumb",
	"calendar.chooseDate": "Choose date",
	"calendar.month": "Month",
	"calendar.nextMonth": "Next month",
	"calendar.pickRange": "Pick a range",
	"calendar.previousMonth": "Previous month",
	"calendar.year": "Year",
	"chart.of": "Of",
	"chart.share": "Share",
	"chart.value": "Value",
	"chat.jumpToLatest": "Jump to latest",
	"chat.latest": "Latest",
	"chat.loadOlder": "Load older messages",
	"chat.message": "Message",
	"chat.messages": "Messages",
	"chat.placeholder": "Write a message…",
	"chat.send": "Send",
	"combobox.showOptions": "Show options",
	"copy.copied": "Copied",
	"copy.copy": "Copy",
	"dateField.chooseTime": "Choose time",
	"dateField.day": "Day",
	"dateField.dayPeriod": "AM/PM",
	"dateField.empty": "Empty",
	"dateField.hour": "Hour",
	"dateField.minute": "Minute",
	"dateField.month": "Month",
	"dateField.second": "Second",
	"dateField.times": "Times",
	"dateField.year": "Year",
	"dialog.cancel": "Cancel",
	"dialog.close": "Close",
	"dropzone.browse": "Browse",
	"dropzone.title": "Drop files here",
	"error.forbidden.message": "You don't have permission to view this page.",
	"error.forbidden.title": "Access denied",
	"error.home": "Go home",
	"error.notFound.message": "The page you're looking for doesn't exist or has moved.",
	"error.notFound.title": "Page not found",
	"error.other.title": "Something's not right",
	"error.server.message": "An unexpected error stopped this page. Try again in a moment.",
	"error.server.title": "Something went wrong",
	"error.unavailable.message": "This page isn't available right now. Please try again soon.",
	"error.unavailable.title": "Back soon",
	"form.checking": "Checking…",
	"form.save": "Save",
	"nav.main": "Main",
	"nav.open": "Open navigation",
	"notifications.empty": "You're all caught up.",
	"notifications.label": "Notifications",
	"notifications.markAllRead": "Mark all read",
	"notifications.unread": "{label}, {count} unread",
	"notifications.unreadOne": "Unread",
	"number.decrease": "Decrease",
	"number.increase": "Increase",
	"pagination.label": "Pagination",
	"pagination.next": "Next",
	"pagination.pages": "Pages",
	"pagination.previous": "Previous",
	"password.show": "Show password",
	"qrCode.label": "QR code",
	"results.none": "No results.",
	"search.clear": "Clear",
	"search.label": "Search",
	"search.placeholder": "Search…",
	"shell.pagesUnder": "Pages under {label}",
	"shell.results": "Results",
	"shell.searchPages": "Search pages",
	"shell.searching": "Searching…",
	"shell.searchPlaceholder": "Search pages…",
	"spinner.loading": "Loading",
	"split.resize": "Resize",
	"table.actions": "Actions",
	"table.clear": "Clear",
	"table.clearFilter": "Clear filter",
	"table.columns": "Columns",
	"table.rowActions": "Row actions",
	"table.selectedRows": "Selected rows",
	"theme.label": "Colour scheme",
	"toast.dismiss": "Dismiss",
	"trace.label": "Trace",
} as const;

export type KitKey = keyof typeof KIT_MESSAGES;

/** The Kit's word for `key` in the Page's Locale, else English, with each `{name}` filled in. */
export const kitText = (
	key: KitKey,
	params?: Readonly<Record<string, string | number>>,
): string => {
	const text = activeLang().messages[`kit.${key}`] ?? KIT_MESSAGES[key];
	return params
		? text.replace(/\{(\w+)\}/g, (all, name: string) => String(params[name] ?? all))
		: text;
};

/** The Page's Locale, for the Kit's dates and numbers; undefined outside a translated Page. */
export const pageLocale = (): string | undefined => activeLang().locale || undefined;

/** The Page's Locale, or `fallback` outside a translated Page. */
export const kitLocale = (fallback = "en-US"): string => pageLocale() ?? fallback;
