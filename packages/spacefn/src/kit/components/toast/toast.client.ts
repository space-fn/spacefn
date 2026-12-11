export interface ToastInput {
	readonly title: string;
	readonly description?: string;
	readonly variant?: "default" | "success" | "error";
	/** How long it shows, in milliseconds; 5000 by default, 0 keeps it. */
	readonly duration?: number;
}

const toaster = (): HTMLElement => {
	let section = document.querySelector<HTMLElement>(".ui-toaster");
	if (!section) {
		section = document.createElement("section");
		section.className = "ui-toaster";
		section.popover = "manual";
		section.ariaLabel = "Notifications";
		document.body.appendChild(section);
	}
	return section;
};

const show = (section: HTMLElement) => {
	if (section.childElementCount === 0) section.hidePopover?.();
	else if (!section.matches(":popover-open")) section.showPopover?.();
};

const dismiss = (toast: Element) => {
	const section = toast.parentElement;
	toast.remove();
	if (section) show(section);
};

/**
 * A countdown that can be held: `hold` stops it and keeps what is left,
 * `run` starts it again from there. `now` and the timer are the caller's, so
 * it runs without a browser.
 */
export const countdown = (
	duration: number,
	done: () => void,
	clock: {
		readonly now: () => number;
		readonly set: (run: () => void, ms: number) => unknown;
		readonly clear: (timer: any) => void;
	} = { now: () => Date.now(), set: (run, ms) => setTimeout(run, ms), clear: clearTimeout },
): { readonly run: () => void; readonly hold: () => void } => {
	let left = duration;
	let started = 0;
	let timer: unknown;
	return {
		run: () => {
			if (timer !== undefined) return;
			started = clock.now();
			timer = clock.set(done, left);
		},
		hold: () => {
			if (timer === undefined) return;
			clock.clear(timer);
			timer = undefined;
			left = Math.max(0, left - (clock.now() - started));
		},
	};
};

/**
 * Dismisses the toast after `duration`. The time stops while the pointer or
 * the focus is on the toast, and while the page is hidden, so it never leaves
 * as someone reads it or reaches for its button.
 */
const schedule = (toast: Element, duration: number) => {
	if (duration <= 0) return;
	let held = false;
	const hidden = () => {
		// Closed by its button: nothing left to time.
		if (!toast.isConnected) document.removeEventListener("visibilitychange", hidden);
		else if (document.hidden) timer.hold();
		else if (!held) timer.run();
	};
	const timer = countdown(duration, () => {
		document.removeEventListener("visibilitychange", hidden);
		dismiss(toast);
	});
	const hold = () => {
		held = true;
		timer.hold();
	};
	const release = () => {
		held = toast.matches(":hover") || toast.contains(document.activeElement);
		if (!held && !document.hidden) timer.run();
	};
	toast.addEventListener("pointerenter", hold);
	toast.addEventListener("focusin", hold);
	toast.addEventListener("pointerleave", release);
	toast.addEventListener("focusout", () => queueMicrotask(release));
	document.addEventListener("visibilitychange", hidden);
	if (!document.hidden) timer.run();
};

const ICON: Record<string, string> = { success: "circle-check", error: "circle-exclamation-point" };

/**
 * Shows a toast, drawn as `toast()` from `spacefn/kit/html` draws it. Plain
 * DOM code for a Datastar page's own scripts.
 */
export const showToast = (input: ToastInput): void => {
	const section = toaster();
	const item = document.createElement("div");
	item.className = "ui-toast";
	item.setAttribute("role", input.variant === "error" ? "alert" : "status");
	if (input.variant && input.variant !== "default") item.dataset.variant = input.variant;
	const icon = input.variant ? ICON[input.variant] : undefined;
	const svg = (name: string) =>
		`<svg class="ui-icon" aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><use href="/__space/icons.svg#${name}"></use></svg>`;
	const content = document.createElement("div");
	content.className = "ui-toast-content";
	const title = document.createElement("div");
	title.className = "ui-toast-title";
	title.textContent = input.title;
	content.appendChild(title);
	if (input.description) {
		const description = document.createElement("div");
		description.className = "ui-toast-description";
		description.textContent = input.description;
		content.appendChild(description);
	}
	const close = document.createElement("button");
	close.className = "ui-toast-close";
	close.type = "button";
	close.ariaLabel = section.dataset.dismiss ?? "Dismiss";
	close.innerHTML = svg("x");
	if (icon) item.insertAdjacentHTML("afterbegin", svg(icon));
	item.appendChild(content);
	item.appendChild(close);
	section.appendChild(item);
	show(section);
	schedule(item, input.duration ?? 5000);
};

/** Shows the toasts the server drew, such as a Command's flash. */
export const showServerToasts = (): void => {
	for (const section of document.querySelectorAll<HTMLElement>(".ui-toaster")) {
		show(section);
		for (const item of section.querySelectorAll(".ui-toast")) schedule(item, 5000);
	}
};

/** A click on a toast's close button dismisses it. */
export const onToastClose = (event: Event): boolean => {
	const close = (event.target as Element).closest(".ui-toast-close");
	const item = close?.closest(".ui-toast");
	if (!item) return false;
	dismiss(item);
	return true;
};
