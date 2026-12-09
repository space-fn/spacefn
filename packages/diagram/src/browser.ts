// The script docs pages load: `spacefn-diagram/dom`'s `run` as `window.spacefnDiagram.run`.
import { run } from "./dom.ts";

declare global {
	interface Window {
		spacefnDiagram?: { run: typeof run };
	}
}

window.spacefnDiagram = { run };
