import { el, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { qrModules, type QrLevel } from "./encode.ts";

export type { QrLevel } from "./encode.ts";

export interface QrCodeOptions {
	/** The text it encodes, such as a two-factor `otpauth://` link from `Totp.uri`. */
	readonly value: string;
	/** What it is, for screen readers. Default: "QR code". */
	readonly label?: string;
	/** How much damage it survives: "L", "M" (default), "Q" or "H". */
	readonly level?: QrLevel;
}

/** The 4 modules of light space a reader needs around the code. */
const QUIET = 4;

/**
 * A QR code as an SVG, encoded here without a dependency: one path of dark
 * squares on a light ground, sized by CSS, crisp at any size.
 */
export const qrCodeNode = (o: QrCodeOptions): Node => {
	const modules = qrModules(o.value, o.level);
	const size = modules.length + QUIET * 2;
	let d = "";
	modules.forEach((row, y) => {
		for (let x = 0; x < row.length; x++) {
			if (!row[x]) continue;
			const start = x;
			while (row[x + 1]) x++;
			d += `M${start + QUIET} ${y + QUIET}h${x - start + 1}v1h-${x - start + 1}z`;
		}
	});
	return el(
		"svg",
		{
			class: "ui-qr-code",
			viewBox: `0 0 ${size} ${size}`,
			role: "img",
			"aria-label": o.label ?? kitText("qrCode.label"),
			"shape-rendering": "crispEdges",
		},
		el("rect", { class: "ui-qr-code-ground", width: size, height: size }),
		el("path", { d }),
	);
};
