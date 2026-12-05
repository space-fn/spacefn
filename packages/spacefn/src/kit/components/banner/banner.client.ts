/**
 * A banner's dismiss button hides its banner and fires `bannerdismiss` on it,
 * which bubbles, so a Datastar page can tell the server not to show it again.
 */
export const onBannerDismiss = (event: MouseEvent): void => {
	const button = (event.target as Element | null)?.closest?.(".ui-banner-dismiss");
	const banner = button?.closest<HTMLElement>(".ui-banner");
	if (!banner) return;
	banner.hidden = true;
	banner.dispatchEvent(new CustomEvent("bannerdismiss", { bubbles: true }));
};
