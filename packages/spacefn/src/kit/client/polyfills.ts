/**
 * Loads a polyfill only where the browser lacks the feature: popovers,
 * invoker commands (`command`/`commandfor`) and `interestfor`. Pages on
 * Effect UI call it from the browser entry; `defineUi()` calls it too.
 */
export const polyfills = async (): Promise<void> => {
	const loads: Array<Promise<unknown>> = [];
	if (!("popover" in HTMLElement.prototype))
		loads.push(import("@oddbird/popover-polyfill/fn").then((m) => m.apply()));
	if (!("commandForElement" in HTMLButtonElement.prototype))
		loads.push(import("invokers-polyfill/fn").then((m) => m.apply()));
	if (!("interestForElement" in HTMLButtonElement.prototype)) loads.push(import("interestfor"));
	await Promise.all(loads);
};
