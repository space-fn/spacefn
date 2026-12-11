// /admin: every workspace, its plan and size, and a button to move it to the other plan.
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { html } from "spacefn/html";

import { layout } from "#lib/admin/layout.ts";
import { overview } from "#modules/workspaces/workspaces.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.map(overview, (rows) =>
		layout(
			"Workspaces",
			rows.length === 0
				? html`<p>No workspaces yet.</p>`
				: html`<table>
						<thead>
							<tr>
								<th>Name</th>
								<th>Address</th>
								<th>Members</th>
								<th>Plan</th>
								<th></th>
							</tr>
						</thead>
						<tbody>
							${rows.map((row) => {
								const other = row.plan === "pro" ? "free" : "pro";
								return html`<tr>
									<td>${row.name}</td>
									<td>/w/${row.slug}</td>
									<td>${row.members}</td>
									<td>${row.plan}</td>
									<td>
										<form class="inline" method="post" action="/admin/workspaces/${row.slug}/plan">
											<input type="hidden" name="plan" value="${other}" />
											<button type="submit">Move to ${other}</button>
										</form>
									</td>
								</tr>`;
							})}
						</tbody>
					</table>`,
		),
	),
);
