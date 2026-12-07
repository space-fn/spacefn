import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { describe, expect, test } from "vitest";

import { pageForHref, readAppIndex } from "../lib/appIndex";
import { hrefAt, lenses, navigate } from "./navigate";

/** A small App laid out the way codegen and the generators lay one out. */
function fixture(files: Record<string, string>): string {
	const dir = mkdtempSync(path.join(tmpdir(), "nav-app-"));
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
		writeFileSync(path.join(dir, file), content);
	}
	return dir;
}

const root = fixture({
	".space/manifest.ts": `export const manifest = {
	ui: {
		pages: [
			{ path: "/", params: [], file: "app/routes/index.ts", tag: "Index" },
			{ path: "/login", params: [], file: "app/routes/login.ts", tag: "Login" },
			{ path: "/s/:shop", params: ["shop"], file: "app/routes/s/[shop]/index.ts", tag: "SShop" },
		],
	},
};`,
	"app/routes/index.ts": "export default Page.make({})\n",
	"app/routes/login.ts": "export default Page.make({})\n",
	"app/routes/s/[shop]/index.ts": "// A shop.\nexport default Page.make({})\n",
	"modules/catalog/api.ts": `import { Command, Query } from "spacefn/ui";

export const ListProducts = Query.make("ListProducts", { payload: {} });
export const AddProduct = Command.make("AddProduct", { payload: {} });
`,
	"modules/catalog/api.server.ts": `export default Api.handle({
	ListProducts: ({ shop }) => onShop(shop, { a: 1 }),
	AddProduct: (input) => add(input),
});
`,
	"modules/shops/models.ts": 'export class Shop extends Model.Class<Shop>("Shop")({}) {}\n',
	"modules/shops/events.ts":
		'export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({ shop: Model.ref(Shop) }) {}\n',
	"modules/users/jobs.ts":
		'export class SendVerification extends Job.Class<SendVerification>("SendVerification")({}) {}\n',
	"database/shop/migrations/2026_01_01_000000_create_products.ts":
		"export default Migration.make({})\n",
});
const index = readAppIndex(root);
const rel = (p: { file: string } | null) => p && path.relative(root, p.file);
const textAt = (p: { file: string; offset: number }, length: number) =>
	readFileSync(p.file, "utf8").slice(p.offset, p.offset + length);

/** Navigates from `|` in `marked`, as if it were in `file`. */
const from = (marked: string, file = path.join(root, "app/routes/x.ts")) =>
	navigate(index, file, marked.replace("|", ""), marked.indexOf("|"));

describe("readAppIndex", () => {
	test("reads Pages from the manifest, the API with handlers, and classes", () => {
		expect(index.pages.find((p) => p.tag === "SShop")).toMatchObject({ path: "/s/:shop" });
		const list = index.api.get("ListProducts")!;
		expect(list.kind).toBe("Query");
		expect(rel(list.handler!)).toBe("modules/catalog/api.server.ts");
		expect(textAt(list.handler!, 13)).toBe("ListProducts:");
		expect(index.classes.get("ShopCreated")).toMatchObject({ kind: "Event" });
		expect(textAt(index.classes.get("Shop")!.declared, 4)).toBe("Shop");
	});
});

describe("navigate", () => {
	test("goes from AppRoute.X and an href to the Page", () => {
		expect(rel(from("AppRoute.Ind|ex.href()"))).toBe("app/routes/index.ts");
		expect(rel(from('h.a.attr("href", "/lo|gin")'))).toBe("app/routes/login.ts");
		expect(rel(from('html`<a href="/s/glo|bex">`'))).toBe("app/routes/s/[shop]/index.ts");
		expect(from('h.a.attr("href", "/nowhere|")')).toBeNull();
	});

	test("goes from a Query to its handler, and from the handler back", () => {
		const handler = from("Query.run(ListPro|ducts)")!;
		expect(rel(handler)).toBe("modules/catalog/api.server.ts");
		const back = navigate(
			index,
			handler.file,
			readFileSync(handler.file, "utf8"),
			handler.offset + 2,
		);
		expect(rel(back)).toBe("modules/catalog/api.ts");
	});

	test("goes from a Model.ref, a Job or an Event to its class", () => {
		expect(rel(from("Model.ref(Sh|op)"))).toBe("modules/shops/models.ts");
		expect(rel(from("SendVerifi|cation.make({ user })"))).toBe("modules/users/jobs.ts");
		expect(from("someLocal|Name")).toBeNull();
	});
});

describe("hrefAt and pageForHref", () => {
	test("read a link only in link positions, and prefer a literal segment", () => {
		expect(hrefAt('Visit.make({ to: "/re|" })'.replace("|", ""), 19)).toBe("/re");
		expect(hrefAt('const x = "/login"', 13)).toBeNull();
		const pages = [
			{ path: "/s/:shop", file: "a", tag: "A" },
			{ path: "/s/new", file: "b", tag: "B" },
		];
		expect(pageForHref(pages, "/s/new")?.tag).toBe("B");
		expect(pageForHref(pages, "/s/acme?x=1")?.tag).toBe("A");
	});
});

describe("lenses", () => {
	test("offer Pretend and Run on a migration, for its database", () => {
		const file = path.join(root, "database/shop/migrations/2026_01_01_000000_create_products.ts");
		const found = lenses(index, file, readFileSync(file, "utf8"));
		expect(found.map((l) => [l.title, l.args])).toEqual([
			["Pretend", [{ file, db: "shop", pretend: true }]],
			["Run", [{ file, db: "shop" }]],
		]);
	});

	test("offer Open in Observe on a Page and on each Query", () => {
		const page = path.join(root, "app/routes/s/[shop]/index.ts");
		expect(lenses(index, page, readFileSync(page, "utf8")).map((l) => l.args)).toEqual([
			[{ file: page, search: "/s" }],
		]);
		const api = path.join(root, "modules/catalog/api.ts");
		const titles = lenses(index, api, readFileSync(api, "utf8")).map(
			(l) => (l.args[0] as any).search,
		);
		expect(titles).toEqual(["ListProducts"]);
	});
});
