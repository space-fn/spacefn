import { Cron, Queue } from "spacefn";

export const Jobs = Queue.make("jobs");
export const Nightly = Cron.make("nightly", "0 3 * * *");
