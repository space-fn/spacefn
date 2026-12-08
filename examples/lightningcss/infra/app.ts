// The app's Stack: one App on the Bun Platform, a Docker container built by configs/Dockerfile.
import { App } from "spacefn";
import { Bun } from "spacefn/bun";
import { Stack } from "spacefn/infra";

export const Releases = App.make("releases", { uses: [] });

export default Stack.make("lightningcss", { platform: Bun, apps: [Releases] });
