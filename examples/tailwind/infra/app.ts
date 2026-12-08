// The app's Stack: one App on the Bun Platform, a Docker container built by configs/Dockerfile.
import { App } from "spacefn";
import { Bun } from "spacefn/bun";
import { Stack } from "spacefn/infra";

import { TeamName } from "./env.ts";

export const Team = App.make("team", { uses: [TeamName] });

export default Stack.make("tailwind", { platform: Bun, apps: [Team] });
