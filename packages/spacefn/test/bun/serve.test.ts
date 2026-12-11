import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { connect, createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { dir } from "./helpers.ts";

const script = fileURLToPath(new URL("fixture/server.ts", import.meta.url));
const hasBun = spawnSync("bun", ["--version"]).status === 0;
// The processes share a Bus only over Redis: SPACE_TEST_REDIS_URL=redis://localhost:6379.
const redisUrl = process.env.SPACE_TEST_REDIS_URL;

const freePort = () =>
	new Promise<number>((resolve) => {
		const server = createServer().listen(0, () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});

const processesOf = (path: string) =>
	spawnSync("pgrep", ["-f", path], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);

describe.each(hasBun ? ["node", "bun"] : ["node"])("serve, under %s", (runtime) => {
	let server: ChildProcess;
	let base: string;
	let log = "";
	const call = async (path: string, body?: unknown) => {
		const response = await fetch(base + path, {
			method: body === undefined ? "GET" : "POST",
			...(body === undefined
				? {}
				: { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
		});
		return { status: response.status, headers: response.headers, body: await response.text() };
	};
	const json = async (path: string, body?: unknown) => JSON.parse((await call(path, body)).body);

	beforeAll(async () => {
		const port = await freePort();
		base = `http://127.0.0.1:${port}`;
		server = spawn(runtime, [script], {
			env: {
				...process.env,
				PORT: String(port),
				FIXTURE_TAG: `${runtime}-${process.pid}-${Date.now()}`,
				SPACE_DATA_DIR: `${dir}/serve-${runtime}`,
				...(redisUrl ? { REDIS_URL: redisUrl } : {}),
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		server.stdout!.on("data", (chunk) => (log += chunk));
		server.stderr!.on("data", (chunk) => (log += chunk));
		for (let i = 0; i < 100 && !log.includes("is listening"); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		expect(log).toContain("is listening");
	});

	afterAll(() => {
		if (server.exitCode === null) server.kill("SIGKILL");
	});

	it("answers GET /up on PORT over IPv4 and IPv6", async () => {
		expect(await json("/up")).toEqual({ status: "up" });
		const v6 = await fetch(`${base.replace("127.0.0.1", "[::1]")}/up`);
		expect(await v6.json()).toEqual({ status: "up" });
	});

	it("serves the client build before routes", async () => {
		const file = await call("/assets/hello.txt");
		expect(file.body).toBe("hello from the client build\n");
		expect(file.headers.get("cache-control")).toContain("immutable");
		expect((await call("/../package.json")).status).toBe(404);
	});

	it("refuses dotfiles and answers every fallback with the security headers", async () => {
		const dotfile = await call("/.hidden");
		expect(dotfile.status).toBe(404);
		expect(dotfile.body).not.toContain("SECRET");
		expect(dotfile.headers.get("x-content-type-options")).toBe("nosniff");
		// A request target that would name another host must not reach the app as that host.
		const raw = await new Promise<string>((resolve) => {
			let text = "";
			const socket = connect(Number(new URL(base).port), "127.0.0.1", () =>
				socket.write("GET //evil.example/whoami HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"),
			);
			socket.on("data", (chunk) => (text += chunk));
			socket.on("close", () => resolve(text));
		});
		expect(raw).toMatch(/^HTTP\/1.1 308/);
		expect(raw.toLowerCase()).toContain("location: /evil.example/whoami\r\n");
		expect(raw.toLowerCase()).toContain("x-content-type-options: nosniff");
	});

	it("answers one range of a static file", async () => {
		const response = await fetch(`${base}/assets/hello.txt`, { headers: { range: "bytes=0-4" } });
		expect(response.status).toBe(206);
		expect(await response.text()).toBe("hello");
		const etag = (await call("/assets/hello.txt")).headers.get("etag")!;
		const again = await fetch(`${base}/assets/hello.txt`, { headers: { "if-none-match": etag } });
		expect(again.status).toBe(304);
	});

	it("refuses a body over the limit, keeping the connection usable", async () => {
		// Refused before reading: the unread rest must not reset the connection the client reuses.
		for (let i = 0; i < 10; i++) {
			const response = await call("/notes", { text: "x".repeat(2 * 1024 * 1024) });
			expect(response.status).toBe(413);
			expect((await call("/ticking")).status).toBe(200);
		}
	});

	it("streams a response as it is made, and ends it when the client leaves", async () => {
		const aborted = new AbortController();
		const response = await fetch(`${base}/ticks`, { signal: aborted.signal });
		const reader = response.body!.getReader();
		let text = "";
		while (text.split("tick").length <= 3)
			text += new TextDecoder().decode((await reader.read()).value);
		expect((await json("/ticking")).ticking).toBe(1);
		aborted.abort();
		for (let i = 0; i < 30 && (await json("/ticking")).ticking > 0; i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		expect((await json("/ticking")).ticking).toBe(0);
	});

	it("serves routes on a libSQL file database", async () => {
		await json("/notes", { text: "first" });
		expect(await json("/notes")).toEqual(["first"]);
		expect((await json("/whoami")).ip).toBe("127.0.0.1");
	});

	it.skipIf(!redisUrl)(
		"runs Jobs in another process, which can reach live requests over the Bus",
		async () => {
			const web = (await json("/whoami")).pid;
			const waiting = json("/mail?to=ada");
			await new Promise((resolve) => setTimeout(resolve, 300));
			await json("/mail", { to: "ada" });
			const { pid } = await waiting;
			expect(pid).toEqual(expect.any(Number));
			expect(pid).not.toBe(web);
		},
	);

	it.skipIf(redisUrl)("runs Jobs in its own process when there is no Redis to share", async () => {
		const web = (await json("/whoami")).pid;
		const waiting = json("/mail?to=ada");
		await new Promise((resolve) => setTimeout(resolve, 300));
		await json("/mail", { to: "ada" });
		expect((await waiting).pid).toBe(web);
	});

	it.skipIf(!redisUrl)("keeps serving when the jobs process crashes, and restarts it", async () => {
		const before = (await json("/mail?to=ada")).pid;
		await json("/mail", { to: "crash" });
		for (let i = 0; i < 50 && !log.includes("jobs process exited"); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		expect(log).toContain("The jobs process exited (1)");
		expect((await call("/whoami")).status).toBe(200);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		await json("/mail", { to: "bo" });
		const after = (await json("/mail?to=bo")).pid;
		expect(after).toEqual(expect.any(Number));
		expect(after).not.toBe(before);
	});

	it.skipIf(!redisUrl)(
		"reaches Channel subscribers on another server, and ends their stream when it stops",
		async () => {
			const port = await freePort();
			let otherLog = "";
			const other = spawn(runtime, [script], {
				env: {
					...process.env,
					PORT: String(port),
					SPACE_ROLE: "web",
					SPACE_DATA_DIR: `${dir}/serve-${runtime}-other`,
					REDIS_URL: redisUrl,
				},
				stdio: ["ignore", "pipe", "pipe"],
			});
			other.stdout!.on("data", (chunk) => (otherLog += chunk));
			other.stderr!.on("data", (chunk) => (otherLog += chunk));
			try {
				for (let i = 0; i < 100 && !otherLog.includes("is listening"); i++)
					await new Promise((resolve) => setTimeout(resolve, 100));
				const room = `${runtime}-${Date.now()}`;
				const response = await fetch(
					`http://127.0.0.1:${port}/_space/channels/news/:room?room=${room}`,
				);
				const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
				let events = "";
				const until = async (text: string) => {
					while (!events.includes(text)) {
						const { value, done } = await reader.read();
						if (done) return;
						events += value;
					}
				};
				await until(": open");
				await json("/news", { room, text: "hello" });
				await until("hello");
				expect(events).toContain('event: Headline\ndata: {"_tag":"Headline","text":"hello"}');

				// SIGTERM ends the stream at once, not cut at the drain timeout.
				const exited = new Promise((resolve) => other.once("exit", resolve));
				const started = Date.now();
				other.kill("SIGTERM");
				expect(await reader.read()).toEqual({ done: true, value: undefined });
				expect(Date.now() - started).toBeLessThan(900);
				await exited;
			} finally {
				if (other.exitCode === null) other.kill("SIGKILL");
			}
		},
		20_000,
	);

	it("stops every process on SIGTERM, cutting a request that outlasts the drain timeout", async () => {
		expect(processesOf(script).length).toBe(redisUrl ? 3 : 1);
		const hanging = fetch(`${base}/hang`).then(
			() => "answered",
			() => "cut",
		);
		await new Promise((resolve) => setTimeout(resolve, 200));
		const exited = new Promise<number | null>((resolve) => server.once("exit", resolve));
		server.kill("SIGTERM");
		expect(await exited).toBe(0);
		expect(await hanging).toBe("cut");
		for (let i = 0; i < 30 && processesOf(script).length > 0; i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		expect(processesOf(script)).toEqual([]);
	});
});
