// A Node app's stack, on port 4890 (the Docker deploy test's), with no env variables.
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

import { Jobs, Nightly } from "./queue.ts";

export const Services = App.make("services", { uses: [Jobs, Nightly], consumes: [Jobs] });

export default Stack.make("services-bun", {
	platform: Node.make({ port: 4890 }),
	apps: [Services],
});
