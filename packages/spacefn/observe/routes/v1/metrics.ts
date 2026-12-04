// OTLP/HTTP JSON metrics from the Apps that use Observe.
import { Endpoint } from "spacefn";
import { decodeMetrics, receive } from "spacefn/observe/runtime";

export default Endpoint.post({ access: "anyone" }).handle(() =>
	receive(decodeMetrics, (metrics) => ({ metrics })),
);
