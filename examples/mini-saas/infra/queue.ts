import { Queue } from "spacefn";

/** Mail to send: invites, verification, password resets and digests. */
export const Emails = Queue.make("emails");
/** Work after an upload or a change that a request shouldn't wait on. */
export const Work = Queue.make("work");
