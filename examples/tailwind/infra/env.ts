import { Env } from "spacefn";

export const TeamName = Env.string("TEAM_NAME", { default: "The team" });
