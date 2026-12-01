# Pawn Playground embed protocol v1

Use the [hosted SDK](embedding.md) for managed embeds. This reference covers direct protocol implementations.

An approved parent loads `/embed` without a fragment. The frame sends `ready` with `protocol: "pawn-playground"`, `version: 1`, and its `instance` ID. The first readiness message contains metadata only and uses a wildcard target. A host can send `hello` with the namespace and version to recover missed readiness. Validate each message’s exact origin and window identity. Subsequent messages use exact target origins.

Send `init` with the instance, a positive, increasing integer `requestId`, and `options` using the direct iframe configuration. Initialization expires 15 seconds after the frame starts waiting. After initialization, send `replace-source` with `source: {code, filename?}`, `set-theme` with `theme`, or `dispose`. Keep the same namespace, version and instance ID, and use a new request ID for every call. Acknowledgements are `initialised`, `updated`, or `error` with the corresponding request ID.

The frame emits `execution-started`, `execution-finished`, and `execution-cancelled`. These carry `action` and, where available, `outcome`. Remove the frame and any host listeners once it is no longer needed.

Direct iframe fragments use `#v1:` followed by unpadded base64url-encoded UTF-8 JSON. A fragment initializes a self-contained frame. Use the messaging flow when you need updates or lifecycle events.
