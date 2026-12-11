// In front of everything: the gate lets OTLP and /login through and the rest
// only to those who may view Observe; then cross-site posts are refused.
import { Middleware } from "spacefn";
import { gate } from "spacefn/internal/observe";

export default [gate, Middleware.csrf()];
