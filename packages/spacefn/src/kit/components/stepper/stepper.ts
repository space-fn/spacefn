import { el, iconNode, type Node } from "../../core/node.ts";

export type StepState = "done" | "current" | "upcoming";

export interface Step {
	readonly title: string;
	readonly description?: string;
	/** Overrides the state `current` gives it, such as a skipped step left `upcoming`. */
	readonly state?: StepState;
}

export interface StepperOptions {
	readonly steps: ReadonlyArray<Step>;
	/** The index of the step under way: those before it are done, those after upcoming. */
	readonly current?: number;
	readonly orientation?: "horizontal" | "vertical";
	readonly label?: string;
}

const SAY: Record<StepState, string> = { done: "done", current: "current", upcoming: "upcoming" };

/** The steps of a flow, such as a checkout or a setup: each done, under way or still to come. */
export const stepperNode = (o: StepperOptions): Node => {
	const current = o.current ?? 0;
	return el(
		"ol",
		{
			class: "ui-stepper",
			"aria-label": o.label,
			"data-orientation": o.orientation === "vertical" ? "vertical" : undefined,
		},
		o.steps.map((step, index) => {
			const state: StepState =
				step.state ?? (index < current ? "done" : index === current ? "current" : "upcoming");
			return el(
				"li",
				{
					class: "ui-stepper-step",
					"data-state": state,
					"aria-current": state === "current" ? "step" : undefined,
				},
				el(
					"span",
					{ class: "ui-stepper-indicator", "aria-hidden": "true" },
					state === "done" ? iconNode("check") : String(index + 1),
				),
				el(
					"span",
					{ class: "ui-stepper-text" },
					el("span", { class: "ui-stepper-title" }, step.title),
					step.description !== undefined &&
						el("span", { class: "ui-stepper-description" }, step.description),
					el("span", { class: "ui-sr-only" }, `, ${SAY[state]}`),
				),
			);
		}),
	);
};
