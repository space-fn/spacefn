// spacefn.dev's WAF rules: block the paths bots probe for (PHP, WordPress, leaked
// secrets) before they reach the Worker. Run with your own login (`alchemy login`):
// `pnpm deploy:waf`. It owns the zone's custom firewall rules, so add new ones here,
// not in the dashboard: the next deploy replaces rules made there.
import * as CF from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

/**
 * URI wildcards (case-insensitive). No bare `*config*`: the docs serve
 * /reference/config and /folders/configs.
 */
const probes = [
	"*.php*",
	"*.env",
	"*.aws*",
	"/wp*",
	"/vendor*",
	"/function*",
	"/.git*",
	"/.svn*",
	"/cgi-bin*",
	"/phpmyadmin*",
	"*/.config*",
	"*/config.json",
	"*/config.yml",
	"*/config.yaml",
];

export default Alchemy.Stack(
	"spacefn-site-waf",
	{ providers: CF.providers(), state: CF.state() },
	Effect.gen(function* () {
		const zone = CF.Zone.Zone.lookup({ name: "spacefn.dev" });
		const waf = yield* CF.Ruleset.Ruleset("waf", {
			zone,
			phase: "http_request_firewall_custom",
			rules: [
				{
					description: "Block bot probes",
					expression: probes.map((path) => `(http.request.uri wildcard r"${path}")`).join(" or "),
					action: "block",
				},
			],
		});
		return { rulesetId: waf.rulesetId };
	}),
);
