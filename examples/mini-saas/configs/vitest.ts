import { defineConfig, mergeConfig } from "vitest/config";

import vite from "./vite.ts";

// The app's Vite config, so tests get the spacefn plugin (and spacefn/assets) too.
export default mergeConfig(
	vite,
	defineConfig({
		test: {
			include: ["{app,lib,modules}/**/*.test.ts"],
			// Each sign-up and sign-in hashes a password, slow on a busy CI runner.
			testTimeout: 30_000,
		},
	}),
);
