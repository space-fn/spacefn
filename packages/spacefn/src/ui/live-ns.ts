// `Live` from `spacefn/ui`: the topics a live Query's `refreshOn` watches beyond its Events' tags.
// Browser-safe, since the browser imports `api.ts`.
export { topic as event, type TopicKey } from "../jobs/event-topic.ts";
export { topic as notifications } from "../notifications/topic.ts";
