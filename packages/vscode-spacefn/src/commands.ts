/** The `spacefn.*` commands: each runs `space` in a terminal at the App's folder. */
import * as path from "node:path";

import * as vscode from "vscode";

import {
	MAKERS,
	appRootOf,
	makeArgs,
	migrateArgs,
	packageManager,
	spaceLine,
	type MigrateOptions,
} from "./cli";

/** Every App in the workspace: each folder with an `infra/app.ts`. */
async function appRoots(): Promise<string[]> {
	const found = await vscode.workspace.findFiles("**/infra/app.ts", "**/node_modules/**");
	return [...new Set(found.map((uri) => path.dirname(path.dirname(uri.fsPath))))].sort();
}

/** The App to run in: `hint`'s, the active file's, the only one, or the one the user picks. */
async function pickApp(hint?: string): Promise<string | undefined> {
	const roots = await appRoots();
	const file = hint ?? vscode.window.activeTextEditor?.document.uri.fsPath;
	const owner = file ? appRootOf(file, roots) : undefined;
	if (owner) return owner;
	if (roots.length <= 1) return roots[0] ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	const picked = await vscode.window.showQuickPick(
		roots.map((root) => ({ label: vscode.workspace.asRelativePath(root), root })),
		{ placeHolder: "Which App?" },
	);
	return picked?.root;
}

const terminals = new Map<string, vscode.Terminal>();

/** Runs `space <args>` in the App's terminal, made on first use. */
async function runSpace(args: string[], hint?: string): Promise<void> {
	const root = await pickApp(hint);
	if (!root) {
		void vscode.window.showWarningMessage("spacefn: no App here (no infra/app.ts).");
		return;
	}
	let terminal = terminals.get(root);
	if (!terminal || terminal.exitStatus) {
		const name = `space · ${path.basename(root)}`;
		terminal = vscode.window.createTerminal({ name, cwd: root });
		terminals.set(root, terminal);
	}
	terminal.show();
	terminal.sendText(spaceLine(packageManager(root), args));
}

async function make(): Promise<void> {
	const maker = await vscode.window.showQuickPick(
		MAKERS.map((m) => ({ label: `make:${m.name}`, description: m.description, maker: m })),
		{ placeHolder: "What to make?" },
	);
	if (!maker) return;
	await makeWith(maker.maker.name);
}

async function makeWith(name: string): Promise<void> {
	const maker = MAKERS.find((m) => m.name === name)!;
	let answer: string | undefined;
	if (maker.ask) {
		answer = await vscode.window.showInputBox({
			prompt: maker.ask.prompt,
			placeHolder: maker.ask.placeholder,
			validateInput: (v) => (v.trim() ? undefined : `${maker.ask!.prompt} is required`),
		});
		if (answer === undefined) return;
		answer = answer.trim();
	}
	await runSpace(makeArgs(maker, answer));
}

/** `space migrate`, also called by a migration's CodeLens with its file and database. */
async function migrate(options: MigrateOptions & { file?: string } = {}): Promise<void> {
	await runSpace(migrateArgs(options), options.file);
}

async function migrateFresh(): Promise<void> {
	const choice = await vscode.window.showQuickPick(
		[
			{ label: "Drop every table and migrate", seed: false },
			{ label: "Drop every table, migrate and seed", seed: true },
		],
		{ placeHolder: "space migrate:fresh asks before it drops anything" },
	);
	if (choice) await migrate({ fresh: true, seed: choice.seed });
}

/** Opens Observe's requests, with what to search for on the clipboard: it has no search link. */
async function openObserve(target: { search?: string } = {}): Promise<void> {
	const base =
		vscode.workspace.getConfiguration("spacefn").get<string>("observe.url") ??
		"http://localhost:4318";
	const url = new URL("/requests", base);
	if (target.search) url.searchParams.set("search", target.search);
	await vscode.env.openExternal(vscode.Uri.parse(url.toString()));
	if (target.search) {
		await vscode.env.clipboard.writeText(target.search);
		void vscode.window.showInformationMessage(
			`Observe opened; "${target.search}" is on the clipboard for its search box.`,
		);
	}
}

export function registerCommands(context: vscode.ExtensionContext): void {
	const commands: Record<string, (...args: any[]) => unknown> = {
		"spacefn.make": make,
		"spacefn.makeTheme": () => makeWith("theme"),
		"spacefn.migrate": (options?: MigrateOptions & { file?: string }) => migrate(options),
		"spacefn.migratePretend": () => migrate({ pretend: true }),
		"spacefn.migrateSeed": () => migrate({ seed: true }),
		"spacefn.migrateFresh": migrateFresh,
		"spacefn.dbStatus": () => runSpace(["migrate:status"]),
		"spacefn.dbSeed": () => runSpace(["db:seed"]),
		"spacefn.routeList": () => runSpace(["route:list"]),
		"spacefn.check": () => runSpace(["check"]),
		"spacefn.gen": () => runSpace(["gen"]),
		"spacefn.openObserve": openObserve,
	};
	for (const [id, run] of Object.entries(commands))
		context.subscriptions.push(vscode.commands.registerCommand(id, run));
	context.subscriptions.push(
		vscode.window.onDidCloseTerminal((closed) => {
			for (const [root, terminal] of terminals) if (terminal === closed) terminals.delete(root);
		}),
	);
}
