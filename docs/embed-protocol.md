# Pawn Playground embed protocol v1

For managed embeds, use the [hosted SDK](embedding.md). To implement the protocol directly, load `/embed` without a fragment from an approved host.

1. Listen for `ready` and capture the frame’s `instance` ID. Send `hello` to request a fresh `ready` if needed.
2. Send `init` with `instance`, `requestId`, and `options` from the core [embed options](embedding.md#options). The frame waits up to 15 seconds for initialization.
3. After `initialised`, send updates as needed.

Every message includes `protocol: "pawn-playground"` and `version: 1`. Validate the sender’s exact origin and window. The initial `ready` uses a wildcard target and contains only metadata. Send all host messages to the exact frame origin.

| Request | Fields |
| --- | --- |
| `init` | `options` |
| `replace-source` | `source` with `code` and optional `filename` |
| `set-theme` | `theme` |
| `dispose` | None |

Each request includes the same `instance` and a positive, increasing integer `requestId`. Replies are `initialised`, `updated`, or `error` and include the request ID. Execution events are `execution-started`, `execution-finished`, and `execution-cancelled`. They include `action`, and finished events also include `outcome`. Remove the iframe and host listeners when the embed is no longer needed.

For a standalone iframe, append `#v1:` followed by unpadded base64url-encoded UTF-8 JSON containing the core options. Use the messaging protocol for updates and execution events.
