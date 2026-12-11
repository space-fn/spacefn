// OTLP/HTTP JSON metrics from the Apps that use Observe.
import { Endpoint } from "spacefn";
import { decodeMetrics, receive } from "spacefn/internal/observe";

export default Endpoint.post({ access: "anyone" }).handle(() =>
	receive(decodeMetrics, (metrics) => ({ metrics })),
);
