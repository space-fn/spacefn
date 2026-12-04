// The app's Stack: one App on the Node Platform, a Docker container built by configs/Dockerfile.
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

import { TeamName } from "./env.ts";

export const Team = App.make("team", { uses: [TeamName] });

export default Stack.make("tailwind", { platform: Node, apps: [Team] });
