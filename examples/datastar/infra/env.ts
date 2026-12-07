import { Env } from "spacefn";

export const Question = Env.string("QUESTION", { default: "Tabs or spaces?" });
