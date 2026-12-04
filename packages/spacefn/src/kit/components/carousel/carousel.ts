import { el, slot, type Node } from "../../core/node.ts";

export interface CarouselOptions {
	readonly label: string;
	readonly items: ReadonlyArray<unknown>;
}

/**
 * Slides in a row that snap as they scroll, with the browser's own scroll
 * buttons and markers where it draws them (`::scroll-button`, `::scroll-marker`).
 * It needs no script.
 */
export const carouselNode = (o: CarouselOptions): Node =>
	el(
		"div",
		{
			class: "ui-carousel",
			role: "region",
			"aria-roledescription": "carousel",
			"aria-label": o.label,
		},
		el(
			"ul",
			{ class: "ui-carousel-content", tabindex: "0" },
			o.items.map((item, index) =>
				el(
					"li",
					{
						class: "ui-carousel-item",
						role: "group",
						"aria-roledescription": "slide",
						"aria-label": `${index + 1} of ${o.items.length}`,
					},
					slot(item),
				),
			),
		),
	);
