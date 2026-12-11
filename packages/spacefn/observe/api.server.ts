// What the dashboard's Queries and Commands run on the server.
import { Api } from "spacefn";
import { Dashboard } from "spacefn/internal/observe";

export default Api.handle({
	About: () => Dashboard.about,
	Overview: Dashboard.overview,
	Requests: Dashboard.requests,
	Trace: Dashboard.trace,
	Exceptions: Dashboard.exceptions,
	SetExceptionStatus: Dashboard.setExceptionStatus,
	SqlQueries: Dashboard.sqlQueries,
	Runs: Dashboard.runs,
	Mails: () => Dashboard.mails,
	SendTestMail: Dashboard.sendTestMail,
	Logs: Dashboard.logs,
	Metrics: Dashboard.metrics,
});
