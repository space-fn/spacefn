// A Bun app's stack, on port 4890 (the Docker deploy test's), with no env variables.
import { App } from "spacefn";
import { Bun } from "spacefn/bun";
import { Stack } from "spacefn/infra";

import { Jobs } from "./queue.ts";

export const Services = App.make("services", { uses: [Jobs] });

export default Stack.make("services-bun", {
	platform: Bun.make({ port: 4890 }),
	apps: [Services],
});
