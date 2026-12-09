import "../src/browser.ts";

// Each type keeps its sample next to its code, so steps that add types never touch this file.
const samples = import.meta.glob<string>("../src/types/*/sample.mmd", {
	query: "?raw",
	import: "default",
	eager: true,
});

const gallery = document.getElementById("gallery")!;
for (const [path, source] of Object.entries(samples).sort(([a], [b]) => a.localeCompare(b))) {
	const name = /types\/([^/]+)\//.exec(path)?.[1] ?? path;
	const section = document.createElement("section");
	section.className = "sample";
	section.id = name;
	const title = document.createElement("h2");
	title.textContent = name;
	const pre = document.createElement("pre");
	pre.textContent = source;
	section.append(title, pre);
	gallery.append(section);
}
window.spacefnDiagram?.run(gallery.querySelectorAll(".sample pre"));

const mode = document.getElementById("mode")!;
const apply = (dark: boolean) => {
	document.documentElement.classList.toggle("dark", dark);
	mode.textContent = dark ? "Light" : "Dark";
	localStorage.setItem("diagram-gallery-dark", dark ? "1" : "");
};
apply(
	new URLSearchParams(location.search).has("dark") ||
		localStorage.getItem("diagram-gallery-dark") === "1",
);
mode.addEventListener("click", () => apply(!document.documentElement.classList.contains("dark")));
