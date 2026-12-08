// The Cloudflare token the Release workflow deploys the site with, kept in its GitHub
// environment. Cloudflare has no OIDC for deploys, so Alchemy makes the token instead
// of the dashboard. Run with your own login (`alchemy login`): `pnpm deploy:ci`.
// Again to change its grants; `alchemy destroy infra/ci.ts --stage prod` revokes it.
import * as CF from "@alchemy.run/cloudflare";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import { Effect, Layer } from "effect";

const repo = { owner: "space-fn", repository: "spacefn" };
/** The GitHub environment the Release workflow's site job runs in. */
const environment = "cloudflare";

export default Alchemy.Stack(
	"spacefn-site-ci",
	{ providers: Layer.mergeAll(CF.providers(), GitHub.providers()), state: CF.state() },
	Effect.gen(function* () {
		const { accountId } = yield* yield* CF.CloudflareEnvironment;
		const account = `com.cloudflare.api.account.${accountId}`;

		const token = yield* CF.ApiToken.AccountApiToken("site-deploy", {
			name: "spacefn-site deploy (GitHub Actions)",
			policies: [
				{
					effect: "allow",
					// The Worker with the KV namespace and R2 bucket every spacefn App gets, the
					// account's workers.dev subdomain, and Alchemy's state store, which keeps its
					// own token in the Secrets Store.
					permissionGroups: [
						"Workers Scripts Write",
						"Workers KV Storage Write",
						"Workers R2 Storage Write",
						"Account Settings Read",
						"Secrets Store Write",
					],
					resources: { [account]: "*" },
				},
				{
					effect: "allow",
					// spacefn.dev as the Worker's custom domain: its DNS record and certificate,
					// and the WAF rule that blocks bot probes.
					permissionGroups: [
						"Zone Read",
						"DNS Write",
						"Workers Routes Write",
						"SSL and Certificates Write",
						"Zone WAF Write",
					],
					resources: { [account]: { "com.cloudflare.api.account.zone.*": "*" } },
				},
			],
		});

		// Passed as the resource, so the environment exists before its secret and variable.
		const env = yield* GitHub.Environment("environment", { ...repo, name: environment });
		yield* GitHub.Secret("api-token", {
			...repo,
			environment: env,
			name: "CLOUDFLARE_API_TOKEN",
			value: token.value,
		});
		yield* GitHub.Variable("account-id", {
			...repo,
			environment: env,
			name: "CLOUDFLARE_ACCOUNT_ID",
			value: accountId,
		});
		return { tokenId: token.tokenId };
	}),
);
