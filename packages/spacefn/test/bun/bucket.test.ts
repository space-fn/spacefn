import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { dir } from "./helpers.ts";

const script = fileURLToPath(new URL("fixture/bucket.ts", import.meta.url));
const hasBun = spawnSync("bun", ["--version"]).status === 0;

// A real S3-compatible store, when one is given: SPACE_TEST_S3_URL=http://key:secret@host:9000/bucket.
const s3 = process.env.SPACE_TEST_S3_URL ? new URL(process.env.SPACE_TEST_S3_URL) : undefined;

const AWS_KEYS = [
	"AWS_BUCKET",
	"AWS_ENDPOINT_URL",
	"AWS_REGION",
	"AWS_ACCESS_KEY_ID",
	"AWS_SECRET_ACCESS_KEY",
];

/** The fixture's checks, run under `bun` with `env` over this process's own, AWS keys left out. */
const runFixture = (env: Record<string, string>) => {
	const base = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !AWS_KEYS.includes(name)),
	);
	const result = spawnSync("bun", [script], { env: { ...base, ...env }, encoding: "utf8" });
	return { status: result.status, output: result.stdout + result.stderr };
};

const CHECKS = [
	"upload",
	"stream upload",
	"html refused",
	"signed URL",
	"presign",
	"variants",
	"native client",
];

describe.runIf(hasBun)("Bucket on Bun", () => {
	it("uploads, signs, presigns and makes variants on the file system", () => {
		const { status, output } = runFixture({ SPACE_DATA_DIR: `${dir}/bucket-fs` });
		expect(output).toContain(CHECKS.map((name) => `ok ${name}`).join("\n"));
		expect(status, output).toBe(0);
	});

	it.runIf(s3)("uploads, signs, presigns and makes variants on S3", () => {
		const { status, output } = runFixture({
			AWS_BUCKET: s3!.pathname.slice(1),
			AWS_ENDPOINT_URL: s3!.origin,
			AWS_REGION: "us-east-1",
			AWS_ACCESS_KEY_ID: decodeURIComponent(s3!.username),
			AWS_SECRET_ACCESS_KEY: decodeURIComponent(s3!.password),
		});
		expect(output).toContain(CHECKS.map((name) => `ok ${name}`).join("\n"));
		expect(status, output).toBe(0);
	});
});
