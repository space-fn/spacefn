// The app's Stack: one App on the Node Platform, a Docker container built by configs/Dockerfile.
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Node } from "spacefn/node";

export const Releases = App.make("releases", { uses: [] });

export default Stack.make("lightningcss", { platform: Node, apps: [Releases] });
