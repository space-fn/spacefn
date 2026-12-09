// The spacefn docs reader in the browser: theme, navigation, code tabs, search,
// Mermaid, and a reload when a docs file changes.
const d = document;
const root = d.documentElement;
const config = JSON.parse(d.getElementById("docs-config")?.textContent ?? "{}");
const base = config.base ?? "/";

const store = {
	get: (key) => {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	set: (key, value) => {
		try {
			localStorage.setItem(key, value);
		} catch {
			// Private windows can refuse storage; the reader works without it.
		}
	},
};

// Theme
const themeChanged = new Set();
d.querySelector(".theme-toggle")?.addEventListener("click", () => {
	const dark = root.classList.toggle("dark");
	store.set("spacefn-docs-theme", dark ? "dark" : "light");
	for (const listener of themeChanged) listener();
});

// Sidebar folders: remember which ones you opened or closed (see NAV_BOOT in layout.ts).
for (const folder of d.querySelectorAll("#sidebar details[data-nav]"))
	folder.addEventListener("toggle", () => {
		let saved = {};
		try {
			saved = JSON.parse(store.get("spacefn-docs-nav") ?? "{}");
		} catch {
			// A bad value starts over.
		}
		saved[folder.dataset.nav] = folder.open;
		store.set("spacefn-docs-nav", JSON.stringify(saved));
	});

// Navigation on narrow screens
const menu = d.querySelector(".menu-btn");
menu?.addEventListener("click", () => {
	menu.setAttribute("aria-expanded", String(d.body.classList.toggle("nav-open")));
});
d.addEventListener("click", (event) => {
	if (d.body.classList.contains("nav-open") && !event.target.closest(".sidebar,.menu-btn"))
		d.body.classList.remove("nav-open");
});
const sidebar = d.querySelector(".sidebar");
const current = sidebar?.querySelector("a.active");
if (sidebar && current) sidebar.scrollTop = current.offsetTop - sidebar.clientHeight / 2;

// Copy buttons
for (const block of d.querySelectorAll(".prose .code-block")) {
	const pre = block.querySelector("pre");
	if (!pre) continue;
	const button = d.createElement("button");
	button.type = "button";
	button.className = "copy-btn";
	button.textContent = "Copy";
	button.addEventListener("click", () => {
		const text = [...pre.querySelectorAll(".line")]
			.filter((line) => !line.classList.contains("remove"))
			.map((line) => line.textContent)
			.join("\n");
		void navigator.clipboard.writeText(text || pre.innerText).then(() => {
			button.textContent = "Copied";
			button.classList.add("copied");
			setTimeout(() => {
				button.textContent = "Copy";
				button.classList.remove("copied");
			}, 1500);
		});
	});
	block.append(button);
}

// Code groups: choosing a tab chooses it in every group with one of that name, and is remembered.
const TABS = "spacefn-docs-tabs";
const chosen = new Set(JSON.parse(store.get(TABS) ?? "[]"));
const selectTab = (group, label) => {
	const tabs = [...group.querySelectorAll('[role="tab"]')];
	const index = tabs.findIndex((tab) => tab.dataset.label === label);
	if (index === -1) return false;
	const panels = group.querySelectorAll('[role="tabpanel"]');
	tabs.forEach((tab, i) => {
		tab.setAttribute("aria-selected", String(i === index));
		panels[i]?.toggleAttribute("hidden", i !== index);
	});
	return true;
};
const groups = [...d.querySelectorAll(".code-group")];
for (const group of groups) {
	for (const label of chosen) if (selectTab(group, label)) break;
	group.querySelector(".code-tabs")?.addEventListener("click", (event) => {
		const tab = event.target.closest('[role="tab"]');
		if (!tab) return;
		const label = tab.dataset.label;
		const top = tab.getBoundingClientRect().top;
		for (const other of groups) selectTab(other, label);
		// Keep the clicked tab where it was, though groups above it changed height.
		window.scrollBy(0, tab.getBoundingClientRect().top - top);
		for (const other of group.querySelectorAll('[role="tab"]')) chosen.delete(other.dataset.label);
		chosen.add(label);
		store.set(TABS, JSON.stringify([...chosen].slice(-12)));
	});
}

// "On this page" follows the scroll
const links = [...d.querySelectorAll(".toc a")];
if (links.length > 0 && "IntersectionObserver" in window) {
	const visible = new Set();
	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries)
				if (entry.isIntersecting) visible.add(entry.target.id);
				else visible.delete(entry.target.id);
			const first = links.find((link) => visible.has(decodeURIComponent(link.hash.slice(1))));
			if (first) for (const link of links) link.classList.toggle("active", link === first);
		},
		{ rootMargin: "-64px 0px -60% 0px" },
	);
	for (const link of links) {
		const heading = d.getElementById(decodeURIComponent(link.hash.slice(1)));
		if (heading) observer.observe(heading);
	}
}

// "Edit this page" opens the file in your editor without leaving the page.
d.querySelector(`.edit-link[href^="${base}_/open"]`)?.addEventListener("click", (event) => {
	event.preventDefault();
	void fetch(event.currentTarget.href);
});

// Search
const dialog = d.querySelector(".search-dialog");
const input = dialog?.querySelector("input");
const list = dialog?.querySelector(".search-results");
let pages;
let selected = 0;

const escapeHtml = (text) =>
	text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const highlight = (text, query) => {
	const i = text.toLowerCase().indexOf(query);
	if (i < 0) return escapeHtml(text);
	return `${escapeHtml(text.slice(0, i))}<mark>${escapeHtml(text.slice(i, i + query.length))}</mark>${escapeHtml(text.slice(i + query.length))}`;
};
const score = (text, query) => {
	const i = text.toLowerCase().indexOf(query);
	if (i < 0) return 0;
	if (i === 0) return 3;
	return /[a-z0-9]/i.test(text[i - 1]) ? 1 : 2;
};
const snippet = (text, query) => {
	const i = text.toLowerCase().indexOf(query);
	const start = Math.max(0, i - 40);
	return (start > 0 ? "…" : "") + text.slice(start, i + query.length + 80);
};

const search = (raw) => {
	const query = raw.trim().toLowerCase();
	const results = [];
	for (const page of pages ?? []) {
		const where = [page.source, page.group].filter(Boolean).join(" › ");
		if (!query) {
			results.push({
				rank: 0,
				href: page.href,
				title: escapeHtml(page.title),
				meta: escapeHtml(where),
			});
			continue;
		}
		const inTitle = score(page.title, query);
		if (inTitle)
			results.push({
				rank: 20 + inTitle,
				href: page.href,
				title: highlight(page.title, query),
				meta: escapeHtml(where),
			});
		for (const section of page.sections) {
			const href = section.id ? `${page.href}#${section.id}` : page.href;
			const title = section.heading ?? page.title;
			const inHeading = section.heading ? score(section.heading, query) : 0;
			if (inHeading) {
				results.push({
					rank: 10 + inHeading,
					href,
					title: highlight(title, query),
					meta: escapeHtml(`${page.title} · ${where}`),
				});
				continue;
			}
			if (section.text.toLowerCase().includes(query))
				results.push({
					rank: score(section.text, query),
					href,
					title: escapeHtml(title),
					meta: escapeHtml(page.title),
					snippet: highlight(snippet(section.text, query), query),
				});
		}
	}
	return results.sort((a, b) => b.rank - a.rank).slice(0, 50);
};

const render = () => {
	if (!pages) {
		list.innerHTML = '<li class="search-empty">Loading…</li>';
		return;
	}
	const results = search(input.value);
	selected = 0;
	list.innerHTML = results.length
		? results
				.map(
					(result, i) =>
						`<li><a href="${result.href}" aria-selected="${i === 0}"><span class="r-title">${result.title}</span>${result.snippet ? `<span class="r-snippet">${result.snippet}</span>` : ""}${result.meta ? `<span class="r-meta">${result.meta}</span>` : ""}</a></li>`,
				)
				.join("")
		: `<li class="search-empty">No results for “${escapeHtml(input.value)}”</li>`;
};

const move = (by) => {
	const anchors = list.querySelectorAll("a");
	if (anchors.length === 0) return;
	anchors[selected].setAttribute("aria-selected", "false");
	selected = (selected + by + anchors.length) % anchors.length;
	anchors[selected].setAttribute("aria-selected", "true");
	anchors[selected].scrollIntoView({ block: "nearest" });
};

const open = () => {
	input.value = "";
	render();
	dialog.showModal();
	input.focus();
	if (!pages)
		void fetch(`${base}_/search.json`)
			.then((response) => response.json())
			.then((index) => {
				pages = index;
				render();
			});
};

if (dialog && input && list) {
	d.querySelector(".topbar-search")?.addEventListener("click", open);
	d.addEventListener("keydown", (event) => {
		const typing = /INPUT|TEXTAREA|SELECT/.test(d.activeElement?.tagName ?? "");
		if (
			((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") ||
			(event.key === "/" && !typing)
		) {
			event.preventDefault();
			if (dialog.open) dialog.close();
			else open();
		}
	});
	input.addEventListener("input", render);
	input.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			move(1);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			move(-1);
		} else if (event.key === "Enter") {
			const anchor = list.querySelectorAll("a")[selected];
			if (anchor) {
				dialog.close();
				location.href = anchor.href;
			}
		}
	});
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog || event.target.closest("a")) dialog.close();
	});
}

/** A computed colour as rgba(), which Mermaid parses: browsers give color-mix() results as color(srgb r g b / a). */
const rgb = (color) => {
	const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(color);
	if (!srgb) return color;
	const [r, g, b] = srgb.slice(1, 4).map((c) => Math.round(Number(c) * 255));
	return `rgba(${r}, ${g}, ${b}, ${srgb[4] ?? 1})`;
};

/** A colour as #rrggbb, for Mermaid settings that are comma-separated lists of colours. */
const hex = (color) => {
	const [r, g, b] = (rgb(color).match(/[\d.]+/g) ?? []).map(Number);
	return `#${[r, g, b]
		.map((c) =>
			Math.round(c ?? 0)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
};

const roundedRect = (x, y, w, h, r) => {
	const q = Math.min(r, w / 2, h / 2);
	return `M${x + q} ${y} H${x + w - q} Q${x + w} ${y} ${x + w} ${y + q} V${y + h - q} Q${x + w} ${y + h} ${x + w - q} ${y + h} H${x + q} Q${x} ${y + h} ${x} ${y + h - q} V${y + q} Q${x} ${y} ${x + q} ${y} Z`;
};

// Class, ER, requirement and state-note boxes are drawn as square paths, and mindmap and
// timeline nodes with a fixed 5px corner, none of which CSS can round: redraw each as a
// rounded rectangle, clip its rows to it and lay the outline on top.
const RECT = /^M(\S+) (\S+) L(\S+) \2 L\3 (\S+) L\1 \4( Z)?$/;
const roundBoxes = (svg, r) => {
	let n = 0;
	for (const box of svg.querySelectorAll("g.node > g.outer-path, g.node > g.label-container")) {
		const [fill, outline] = box.querySelectorAll(":scope > path");
		const m = fill?.getAttribute("d")?.match(RECT);
		if (!m) continue;
		const [x, y] = [Math.min(+m[1], +m[3]), Math.min(+m[2], +m[4])];
		const [w, h] = [Math.abs(m[3] - m[1]), Math.abs(m[4] - m[2])];
		const d = roundedRect(x, y, w, h, r);
		fill.setAttribute("d", d);
		outline?.setAttribute("d", d);
		const node = box.parentElement;
		const rows = node.querySelectorAll(":scope > [class^=row-rect]");
		if (rows.length) {
			const clip = svg.ownerDocument.createElementNS(svg.namespaceURI, "clipPath");
			clip.id = `${svg.id}-box-${n++}`;
			clip.innerHTML = `<path d="${d}"/>`;
			node.prepend(clip);
			for (const row of rows) row.setAttribute("clip-path", `url(#${clip.id})`);
		}
		if (outline) {
			// Out of its group, Mermaid's `.node path` rule would fill it over the labels.
			outline.style.setProperty("fill", "none", "important");
			node.append(outline);
		}
	}
	for (const bkg of svg.querySelectorAll('path.node-bkg[d*="q"]')) {
		const { x, y, width, height } = bkg.getBBox();
		bkg.setAttribute("d", roundedRect(x, y, width, height, r));
	}
};

const SHAPES = ":is(rect, circle, ellipse, polygon, path.basic, path.outer-path)";
const DIAGRAM_CSS = [
	// Flat, like a whiteboard: no shadows, Mermaid's own included.
	"* { filter: none !important; }",
	`.node ${SHAPES}, rect.actor, .note, rect.labelBox { stroke-width: 1.5px; }`,
	// Corners follow Kit's --radius: boxes take it whole, small bars and tags its small step.
	".node rect, rect.actor, rect.note, .note-cluster rect, .cluster rect, .statediagram-cluster rect, rect.task.task-type-0, rect.journey-section, .node-bkg { rx: var(--radius, 8px) !important; ry: var(--radius, 8px) !important; }",
	"rect.task, rect.branchLabelBkg, rect.commit-label-bkg { rx: calc(var(--radius, 8px) - 4px) !important; ry: calc(var(--radius, 8px) - 4px) !important; }",
	...[2, 3, 4, 5].map(
		(n) =>
			`.node:nth-of-type(5n + ${n % 5}) ${SHAPES} { fill: var(--docs-diagram-fill-${n}); stroke: var(--docs-diagram-stroke-${n}); }`,
	),
	".nodeLabel, .actor, .messageText, .noteText, .labelText, .loopText { font-weight: 500; }",
	".cluster rect { stroke-dasharray: 6 4; }",
	// A composite state's body sits inside its outline: a second outline would double it.
	".statediagram-cluster rect.inner { stroke: none; }",
	".cluster-label .nodeLabel { font-weight: 600; color: var(--muted-foreground); }",
	".flowchart-link, .messageLine0, .messageLine1 { stroke-width: 2px; stroke-linecap: round; stroke-linejoin: round; }",
	".actor-line { stroke-dasharray: 4 6; stroke-linecap: round; }",
	".labelBkg { background: transparent; }",
	"span.edgeLabel { background: transparent; }",
	".edgeLabel p { margin: 0; background: var(--docs-diagram-label); padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 500; color: var(--muted-foreground); }",
	".edgeLabel rect, .edgeLabel .label rect { fill: transparent; }",
	// Mindmap and timeline nodes: an outline in their section's hue (section n is filled with
	// cScale n + 1), not a thick underline.
	":is(.mindmap-node, .timeline-node) line { display: none; }",
	":is(.mindmap-node, .timeline-node) .node-bkg { stroke-width: 1.5px; }",
	...Array.from(
		{ length: 13 },
		(_, i) =>
			`:is(.mindmap-node, .timeline-node).section-${i - 1} .node-bkg { stroke: var(--docs-diagram-stroke${i % 5 ? `-${(i % 5) + 1}` : ""}); }`,
	),
	// Sankey flows multiply into the canvas, which turns them black in dark mode.
	"g.link { mix-blend-mode: normal !important; }",
].join("\n");

// A diagram, full screen: drag or scroll to pan, pinch or Ctrl/⌘ + scroll to zoom, like a
// whiteboard. The buttons and + − 0 zoom too; Esc closes.
const viewer = d.createElement("dialog");
viewer.className = "diagram-viewer";
viewer.setAttribute("aria-label", "Diagram");
viewer.innerHTML = `<div class="diagram-stage"><div class="diagram-canvas"></div></div><div class="diagram-tools" role="toolbar" aria-label="Zoom"><button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="fit" class="diagram-scale" aria-label="Fit to screen">100%</button><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="close" aria-label="Close">✕</button></div>`;
d.body.append(viewer);
const stage = viewer.querySelector(".diagram-stage");
const canvas = viewer.querySelector(".diagram-canvas");
const scaleLabel = viewer.querySelector(".diagram-scale");
const view = { x: 0, y: 0, scale: 1, width: 0, height: 0 };
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const place = () => {
	canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
	scaleLabel.textContent = `${Math.round(view.scale * 100)}%`;
};
const fit = () => {
	const { clientWidth: w, clientHeight: h } = stage;
	view.scale = Math.min(
		MAX_SCALE,
		Math.max(MIN_SCALE, Math.min(w / view.width, h / view.height) * 0.9),
	);
	view.x = (w - view.width * view.scale) / 2;
	view.y = (h - view.height * view.scale) / 2;
	place();
};
// Zooms by `factor`, keeping the point at (px, py) in the stage where it is.
const zoom = (factor, px = stage.clientWidth / 2, py = stage.clientHeight / 2) => {
	const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
	view.x = px - ((px - view.x) * scale) / view.scale;
	view.y = py - ((py - view.y) * scale) / view.scale;
	view.scale = scale;
	place();
};
const openDiagram = (svg) => {
	const box = svg.viewBox.baseVal;
	view.width = box?.width || svg.getBoundingClientRect().width;
	view.height = box?.height || svg.getBoundingClientRect().height;
	const copy = svg.cloneNode(true);
	copy.removeAttribute("style");
	copy.setAttribute("width", String(view.width));
	copy.setAttribute("height", String(view.height));
	canvas.replaceChildren(copy);
	viewer.showModal();
	fit();
};
viewer.querySelector(".diagram-tools").addEventListener("click", (event) => {
	const action = event.target.closest("button")?.dataset.zoom;
	if (action === "in") zoom(1.25);
	else if (action === "out") zoom(0.8);
	else if (action === "fit") fit();
	else if (action === "close") viewer.close();
});
viewer.addEventListener("keydown", (event) => {
	if (event.key === "+" || event.key === "=") zoom(1.25);
	else if (event.key === "-") zoom(0.8);
	else if (event.key === "0") fit();
	else return;
	event.preventDefault();
});
viewer.addEventListener("close", () => canvas.replaceChildren());
stage.addEventListener(
	"wheel",
	(event) => {
		event.preventDefault();
		const rect = stage.getBoundingClientRect();
		if (event.ctrlKey || event.metaKey)
			zoom(Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
		else {
			view.x -= event.deltaX;
			view.y -= event.deltaY;
			place();
		}
	},
	{ passive: false },
);
// One pointer pans; two pinch.
const pointers = new Map();
stage.addEventListener("pointerdown", (event) => {
	stage.setPointerCapture(event.pointerId);
	pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
});
stage.addEventListener("pointermove", (event) => {
	const last = pointers.get(event.pointerId);
	if (!last) return;
	const next = { x: event.clientX, y: event.clientY };
	if (pointers.size === 1) {
		view.x += next.x - last.x;
		view.y += next.y - last.y;
		place();
	} else if (pointers.size === 2) {
		const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
		const rect = stage.getBoundingClientRect();
		const before = Math.hypot(last.x - other.x, last.y - other.y);
		const after = Math.hypot(next.x - other.x, next.y - other.y);
		if (before > 0)
			zoom(after / before, (next.x + other.x) / 2 - rect.left, (next.y + other.y) / 2 - rect.top);
	}
	pointers.set(event.pointerId, next);
});
for (const type of ["pointerup", "pointercancel"])
	stage.addEventListener(type, (event) => pointers.delete(event.pointerId));
stage.addEventListener("dblclick", (event) => {
	const rect = stage.getBoundingClientRect();
	zoom(2, event.clientX - rect.left, event.clientY - rect.top);
});

// Mermaid, served with the reader: until it loads, or if it fails, the source shows instead.
if (config.mermaid) {
	const blocks = [...d.querySelectorAll("pre.mermaid")];
	const sources = blocks.map((block) => block.textContent);
	for (const block of blocks) {
		const button = d.createElement("button");
		button.type = "button";
		button.className = "diagram-open";
		button.textContent = "Expand";
		button.setAttribute("aria-label", "Open the diagram full screen");
		const show = () => {
			const svg = block.querySelector("svg");
			if (svg) openDiagram(svg);
		};
		button.addEventListener("click", show);
		block.addEventListener("click", show);
		block.parentElement.append(button);
	}
	new Promise((done, fail) => {
		const script = d.createElement("script");
		script.src = config.mermaid;
		script.onload = () => done(window.mermaid);
		script.onerror = fail;
		d.head.append(script);
	})
		.then((mermaid) => {
			// Diagrams drawn like a whiteboard: the text font, soft pastel shapes with round
			// corners, nodes cycling through the palette, and round connectors whose labels sit
			// on chips. The colours are reader.css's `--docs-diagram-*`.
			const fontFamily = getComputedStyle(root).getPropertyValue("--font-sans").trim();
			const fontSize = 14;
			const draw = () => {
				blocks.forEach((block, i) => {
					block.removeAttribute("data-processed");
					block.textContent = sources[i];
				});
				// The tokens are color-mix() and light-dark(), which Mermaid can't parse, so each is
				// resolved on a probe and handed over as rgba().
				const probe = document.body.appendChild(document.createElement("span"));
				const color = (name) => {
					probe.style.color = `var(--docs-diagram-${name})`;
					return rgb(getComputedStyle(probe).color);
				};
				// Mermaid's per-type palettes (mindmap, timeline and kanban's cScale, git branches,
				// pie slices) come out near black in dark mode, so each cycles through the five fills.
				const fills = ["fill", "fill-2", "fill-3", "fill-4", "fill-5"].map(color);
				const strokes = ["stroke", "stroke-2", "stroke-3", "stroke-4", "stroke-5"].map(color);
				const text = color("text");
				probe.style.paddingLeft = "var(--radius, 8px)";
				const radius = parseFloat(getComputedStyle(probe).paddingLeft);
				const palette = {};
				for (let i = 0; i < 12; i++) {
					palette[`cScale${i}`] = fills[i % 5];
					palette[`cScalePeer${i}`] = strokes[i % 5];
					palette[`cScaleLabel${i}`] = text;
					palette[`pie${i + 1}`] = fills[i % 5];
				}
				for (let i = 0; i < 8; i++) {
					palette[`git${i}`] = strokes[i % 5];
					palette[`gitBranchLabel${i}`] = text;
				}
				// C4 draws dark blues and greys under white text: give each kind a palette fill
				// instead, and external ones the section's neutral.
				const c4 = { rect_border_color: color("section-stroke") };
				for (const [kind, n] of [
					["person", 1],
					["system", 0],
					["container", 2],
					["component", 3],
				])
					for (const shape of ["", "_db", "_queue"]) {
						if (kind === "person" && shape) continue;
						c4[`${kind}${shape}_bg_color`] = fills[n];
						c4[`${kind}${shape}_border_color`] = strokes[n];
						c4[`external_${kind}${shape}_bg_color`] = color("label");
						c4[`external_${kind}${shape}_border_color`] = color("section-stroke");
					}
				mermaid.initialize({
					startOnLoad: false,
					theme: "base",
					fontFamily,
					fontSize,
					darkMode: root.classList.contains("dark"),
					themeVariables: {
						fontFamily,
						fontSize: `${fontSize}px`,
						background: "transparent",
						// Flat: no gradient borders or drop shadows.
						useGradient: false,
						dropShadow: "none",
						radius,
						primaryColor: color("fill"),
						primaryBorderColor: color("stroke"),
						primaryTextColor: color("text"),
						secondaryColor: color("fill-2"),
						tertiaryColor: color("section"),
						lineColor: color("line"),
						textColor: color("text"),
						clusterBkg: color("section"),
						clusterBorder: color("section-stroke"),
						edgeLabelBackground: color("label"),
						actorBkg: color("fill"),
						actorBorder: color("stroke"),
						actorTextColor: color("text"),
						actorLineColor: color("section-stroke"),
						signalColor: color("line"),
						signalTextColor: color("text"),
						labelBoxBkgColor: color("fill-2"),
						labelBoxBorderColor: color("stroke"),
						noteBkgColor: color("note"),
						noteBorderColor: color("note-stroke"),
						noteTextColor: color("text"),
						activationBkgColor: color("fill-2"),
						activationBorderColor: color("stroke"),
						...palette,
						commitLabelColor: text,
						commitLabelBackground: color("label"),
						pieStrokeColor: color("section-stroke"),
						pieOuterStrokeColor: color("section-stroke"),
						pieTitleTextColor: text,
						pieSectionTextColor: text,
						pieLegendTextColor: text,
						rowOdd: fills[0],
						rowEven: color("label"),
						xyChart: { plotColorPalette: strokes.map(hex).join(", ") },
						packet: {
							blockFillColor: fills[0],
							blockStrokeColor: strokes[0],
							labelColor: text,
							titleColor: text,
							startByteColor: text,
							endByteColor: text,
						},
					},
					themeCSS: DIAGRAM_CSS,
					c4,
					// Each flow in its source's colour, not a gradient.
					sankey: { linkColor: "source" },
					flowchart: { curve: "basis", padding: 12, nodeSpacing: 40, rankSpacing: 48 },
					sequence: { actorMargin: 64, boxMargin: 12, noteMargin: 12, messageMargin: 40 },
				});
				// C4 hard-codes 12px corners, white text that the palette's light fills can't carry,
				// and grey lines with black arrowheads that vanish in dark mode.
				const line = color("line");
				probe.remove();
				return mermaid.run({ nodes: blocks }).then(() => {
					for (const svg of d.querySelectorAll("svg[aria-roledescription]"))
						roundBoxes(svg, radius);
					for (const svg of d.querySelectorAll('svg[aria-roledescription="c4"]')) {
						for (const el of svg.querySelectorAll('rect[style*="rx:"]'))
							for (const corner of ["rx", "ry"])
								el.style.setProperty(corner, `${radius}px`, "important");
						for (const el of svg.querySelectorAll('[style*="#FFFFFF"]'))
							el.style.setProperty("fill", text, "important");
						for (const el of svg.querySelectorAll('[stroke="#444444"], [stroke="#000000"]'))
							el.setAttribute("stroke", line);
						for (const el of svg.querySelectorAll('[fill="#444444"], [fill="black"]'))
							el.setAttribute("fill", line);
					}
				});
			};
			themeChanged.add(() => void draw());
			return draw();
		})
		.catch((error) => console.warn("space docs: Mermaid didn't load", error));
}

// Reload when a docs file changes.
if ("EventSource" in window && config.live !== false) {
	const events = new EventSource(`${base}_/events`);
	events.onmessage = (event) => {
		if (event.data === "reload") location.reload();
	};
}
