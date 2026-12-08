// Observe: the dashboard of the app's requests, errors, SQL, Jobs and logs.
// An App reports to it when its `uses` lists it. Without Auth, the token opens the
// dashboard and is what the Apps send.
import { Env } from "spacefn";
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
