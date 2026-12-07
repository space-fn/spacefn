import { el, type Node } from "../../core/node.ts";

export interface SliderOptions {
	readonly name?: string;
	readonly id?: string;
	readonly value?: number;
	readonly min?: number;
	readonly max?: number;
	readonly step?: number;
	readonly label?: string;
}

/** A native range input. */
export const sliderNode = (o: SliderOptions = {}): Node =>
	el("input", {
		class: "ui-slider",
		type: "range",
		name: o.name,
		id: o.id,
		value: o.value,
		min: o.min,
		max: o.max,
		step: o.step,
		"aria-label": o.label,
	});
