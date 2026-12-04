import { Queue } from "spacefn";

/** Mail to send, as Jobs: the jobs process runs them, so a slow provider doesn't hold a request. */
export const Emails = Queue.make("emails");
