# Durations are readable strings or Effect Durations

Every spacefn option that takes a length of time (`ttl`, `window`, `expiresIn`, `unique.ttl` and the rest) takes `` `${number} ${Unit}` `` such as `"30 days"`, or an Effect `Duration`. It never takes a bare number or `"Infinity"`. Effect's own `Duration.Input` allows both, but a bare number hides its unit (is `2592000000` thirty days?), and `"Infinity"` makes it easy to grant something that never expires by accident. To make something last forever, leave the option out.
