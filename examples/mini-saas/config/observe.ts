// Observe: the dashboard of every App's requests, errors, SQL, Jobs and logs.
// Without Auth on it, a token opens it and is what the Apps send.
import { Env } from "spacefn";
import { Observe } from "spacefn/observe";

export const Dashboard = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
