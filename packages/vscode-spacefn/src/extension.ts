import * as path from "node:path";

import * as vscode from "vscode";
import { LanguageClient, TransportKind } from "vscode-languageclient/node";

import { registerCommands } from "./commands";

let client: LanguageClient | undefined;

export function activate(context: vscode.ExtensionContext): void {
	const serverModule = context.asAbsolutePath(path.join("server-out", "server.js"));
	const serverOptions = {
		run: { module: serverModule, transport: TransportKind.ipc },
		debug: { module: serverModule, transport: TransportKind.ipc },
	};
	const clientOptions = {
		documentSelector: [
			{ scheme: "file", language: "sql" },
			{ scheme: "file", language: "typescript" },
			{ scheme: "file", language: "javascript" },
			{ scheme: "file", language: "typescriptreact" },
			{ scheme: "file", language: "javascriptreact" },
		],
		// Sends the `spacefn.*` settings to the server on start and on every change.
		synchronize: { configurationSection: "spacefn" },
	};
	client = new LanguageClient("spacefn", "spacefn SQL", serverOptions, clientOptions);
	const disposable = client.start();
	context.subscriptions.push({
		dispose: () => {
			void disposable.then(() => client?.stop());
		},
	});

	registerCommands(context);
}

export function deactivate(): Promise<void> | undefined {
	return client?.stop();
}
