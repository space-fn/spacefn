/**
 * Message scrollers: they open at the newest message and follow new ones
 * while the reader is there. Scrolled up, the reader keeps their place, and
 * the latest button shows with a count of what came in. Older messages
 * loaded above keep the reader's place too.
 */

interface Follow {
	/** Within reach of the end, so new messages scroll into view. */
	stuck: boolean;
	/** How far the reader is from the end, kept to hold their place. */
	fromEnd: number;
	unread: number;
	/** Until when added messages are older ones, after the older button. */
	olderUntil: number;
}

const SCROLLER = ".ui-message-scroller";
/** How close to the end still counts as there. */
const SLACK = 32;
const follows = new WeakMap<HTMLElement, Follow>();

const followOf = (scroller: HTMLElement): Follow => {
	let follow = follows.get(scroller);
	if (!follow) {
		follow = { stuck: true, fromEnd: 0, unread: 0, olderUntil: 0 };
		follows.set(scroller, follow);
		toEnd(scroller, false);
	}
	return follow;
};

const latestOf = (scroller: HTMLElement) =>
	scroller.querySelector<HTMLElement>(":scope > .ui-message-scroller-latest");

const showUnread = (scroller: HTMLElement, follow: Follow) => {
	scroller.toggleAttribute("data-away", !follow.stuck);
	const latest = latestOf(scroller);
	if (!latest) return;
	if (follow.unread > 0) {
		latest.dataset.unread = String(follow.unread);
		latest.setAttribute(
			"aria-label",
			`Jump to latest, ${follow.unread} new message${follow.unread === 1 ? "" : "s"}`,
		);
	} else {
		delete latest.dataset.unread;
		latest.setAttribute("aria-label", "Jump to latest");
	}
};

const toEnd = (scroller: HTMLElement, smooth: boolean) => {
	const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
	scroller.scrollTo({
		top: scroller.scrollHeight,
		behavior: smooth && !reduce ? "smooth" : "auto",
	});
};

const measure = (scroller: HTMLElement, follow: Follow) => {
	follow.fromEnd = scroller.scrollHeight - scroller.scrollTop;
	follow.stuck = follow.fromEnd - scroller.clientHeight <= SLACK;
	if (follow.stuck) follow.unread = 0;
	showUnread(scroller, follow);
};

/** How many messages an added element brings: its bubbles, else its messages. */
const messagesIn = (node: Node): number => {
	if (!(node instanceof Element)) return 0;
	const bubbles = (node.matches(".ui-bubble") ? 1 : 0) + node.querySelectorAll(".ui-bubble").length;
	return (
		bubbles || (node.matches(".ui-message") ? 1 : 0) + node.querySelectorAll(".ui-message").length
	);
};

const isControl = (node: Node) =>
	node instanceof Element &&
	node.closest(".ui-message-scroller-top, .ui-message-scroller-latest") !== null;

const onChanges = (changes: ReadonlyArray<MutationRecord>) => {
	const touched = new Map<HTMLElement, number>();
	for (const change of changes) {
		const target = change.target instanceof Element ? change.target : change.target.parentElement;
		if (!target) continue;
		// A scroller just drawn: open it at the newest message.
		for (const node of change.addedNodes)
			if (node instanceof HTMLElement)
				for (const scroller of [
					...(node.matches(SCROLLER) ? [node] : []),
					...node.querySelectorAll<HTMLElement>(SCROLLER),
				])
					followOf(scroller);
		const scroller = target.closest<HTMLElement>(SCROLLER);
		if (!scroller || isControl(target)) continue;
		let added = 0;
		for (const node of change.addedNodes) if (!isControl(node)) added += messagesIn(node);
		touched.set(scroller, (touched.get(scroller) ?? 0) + added);
	}
	const now = Date.now();
	for (const [scroller, added] of touched) {
		const follow = followOf(scroller);
		if (now < follow.olderUntil) {
			// Older messages came in above: keep the reader where they were.
			scroller.scrollTop = scroller.scrollHeight - follow.fromEnd;
			follow.olderUntil = now + 300;
		} else if (follow.stuck) toEnd(scroller, false);
		else follow.unread += added;
		measure(scroller, follow);
	}
};

const onScroll = (event: Event) => {
	const scroller = event.target;
	if (scroller instanceof HTMLElement && scroller.matches(SCROLLER))
		measure(scroller, followOf(scroller));
};

const onClick = (event: MouseEvent) => {
	const target = event.target as Element | null;
	const latest = target?.closest?.<HTMLElement>(".ui-message-scroller-latest");
	const older = target?.closest?.<HTMLElement>(".ui-message-scroller-older");
	const scroller = (latest ?? older)?.closest<HTMLElement>(SCROLLER);
	if (!scroller) return;
	if (latest) {
		toEnd(scroller, true);
		scroller.focus({ preventScroll: true });
		return;
	}
	followOf(scroller).olderUntil = Date.now() + 10_000;
	// For `data-on:loadolder` in Datastar; a Page has `onLoadOlder` on the button.
	scroller.dispatchEvent(new CustomEvent("loadolder", { bubbles: true }));
};

/** Follows every message scroller on the page, and those drawn later. */
export const followScrollers = (): void => {
	for (const scroller of document.querySelectorAll<HTMLElement>(SCROLLER)) followOf(scroller);
	// `scroll` doesn't bubble: listen while it's captured.
	document.addEventListener("scroll", onScroll, true);
	document.addEventListener("click", onClick);
	new MutationObserver(onChanges).observe(document.documentElement, {
		childList: true,
		subtree: true,
		// A message whose text streams in keeps the end in view too.
		characterData: true,
	});
};
