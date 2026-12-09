# Engine operations - design

Date: 2026-12-09. Status: proposed, design for review. It answers two outside
pull requests (plugin engine routes, `/v1/engines/:code/*path`, and model
package folders with a `pom-model.json` descriptor) and keeps their intent.

## Intent

An inference engine plugin today serves exactly one kind of request: text
generation, `POST /pom/generate` on its `engine.upstream` (`inference.md`
7.1). Some engines are not text generators: decision and classification
engines (typed questions answered by label logits or by heads over hidden
states), embedders, audio or image scorers. Their authors want:

- the POM's Deploy screen to place their models, as it does for GGUF and
  Hugging Face folders;
- the POM's network to route a request to the machine that serves the model,
  with the same keys, roles, mutual TLS and audit as `/v1`;
- the operations themselves (`decide`, `readout`, `embed`, ...) to live in
  the plugin, not in the core.

The core gains one generic piece: an engine **declares** its operations with
their limits, and the gateway authenticates, meters, routes and relays them.
The core knows no engine and no operation by name.

## Non-goals

- A raw proxy to a plugin. No undeclared path is ever reached.
- Tensors over the public API. An operation's input and output are the
  engine's own JSON (or a declared media type), never a generic tensor
  interface.
- Engine-specific code in the core (no s1s2, ONNX or decision code).
- Changing `/pom/generate`, `/v1/chat/completions` or `/v1/systemone`.

## Part 1 - Declared operations

### Declaration (service, `host.services`)

An inference service adds an optional `operations` array beside the fields it
publishes today. Older nodes ignore the field; older plugins do not send it.

```json
"operations": [
  {"name": "decide",
   "max_body_kb": 256,
   "accept": ["application/json"],
   "produce": ["application/json"],
   "stream": false,
   "timeout_s": 60,
   "unit": "request",
   "roles": ["admin", "worker", "visitor"]}
]
```

| Field | Rule |
|---|---|
| `name` | `[a-z0-9][a-z0-9._-]{0,47}`, may contain `/` between segments, no `..`, at most 32 operations per service. |
| `max_body_kb` | 1..4096. The node refuses a larger body with 413 before reading past the limit. Default 256. |
| `accept` | Request media types, from an allowlist: `application/json`, `audio/wav`, `audio/ogg`, `image/png`, `image/jpeg`, `image/webp`. Default `application/json`. |
| `produce` | Response media types, from an allowlist: `application/json`, `text/event-stream`, `audio/wav`, `audio/ogg`. Never `text/html`, `text/javascript`, `image/svg+xml` or anything a browser executes. |
| `stream` | `true` lets the answer be `text/event-stream`, relayed as it arrives. |
| `timeout_s` | 1..600, default 60. The node cancels the upstream call and answers 504. |
| `unit` | How the call is metered: `request` (one unit per call) or `gpu_second` (the engine reports `x_pom.usage.gpu_ms` in its JSON answer or the last SSE event; the node bounds it by the wall time it measured). |
| `roles` | Which roles may call it, a subset of the deployment's own access rules. Default: the same roles that may use the model on `/v1`. |

An invalid entry drops that operation only, with a line in the plugin's log
and on the Services screen.

### Public route

`POST /v1/engines/<code>/<operation>`, on the gateway port, same
authentication as every `/v1` route: an active API key minted by this node.
The request carries the model:

- JSON body: a top-level `model` string;
- other media types: a `model` query parameter.

The node:

1. Checks the key's scope (Part 3) allows `engine:<code>` or
   `engine:<code>/<operation>`.
2. Resolves the model to a deployment whose service is `<code>` and whose
   service declares `<operation>`; otherwise 404 with a fixed message.
3. Checks the caller's role against `roles`, the deployment's access rules
   and, for a visitor, the prepaid credit gate with the declared `unit`
   (Part 2).
4. Picks the machine with the same planner as generation: a live peer that
   announces `engine/plugin-v1:<code>` and serves the model, least busy
   first, round robin across equals.
5. Relays the body with the limits above (below).
6. Writes one audit record: key, caller, model, operation, bytes in and out,
   duration, status, units. Never the body.

### Between machines

The gateway posts to the target's
`POST /api/internal/plugins/<code>/engine/op/<operation>` over mutual TLS,
signed as every node-to-node call. The target checks the caller is a member
allowed to use its serving routes, checks the operation is declared by its
own running service (it never trusts the caller's copy of the declaration),
applies the same body limit, and posts to its own engine. A new capability
`engine/plugin-ops-v1` marks nodes that take this route; a gateway only picks
a target that announces it, so a mixed network keeps working.

### Plugin side

The node posts to `POST /pom/op/<operation>` on `engine.upstream`, with the
same `Authorization: Bearer <token>` as `/pom/generate` and the request's
`content-type`. The plugin sees loopback only, as today.

### Relay rules (the response)

- The status is relayed only if it is 200, 400, 404, 409, 413, 422, 429 or
  503; anything else becomes 502 with a fixed message.
- The `content-type` must match one of the operation's `produce` types;
  otherwise the node answers 502 and logs the mismatch. The node sets the
  header itself; no other plugin header passes, except `retry-after` on 429
  and 503.
- Every answer carries `x-content-type-options: nosniff`,
  `content-security-policy: sandbox; default-src 'none'`,
  `cache-control: no-store` and `content-disposition: inline` with no file
  name.
- The body is streamed, never buffered whole; a non-streaming answer is cut
  at 8 MiB with a 502.
- An error body from the plugin is relayed only if it is JSON of the form
  `{"error": {"message": string <= 300 chars}}`; anything else becomes a
  fixed message. Node errors never carry internal addresses, paths or peer
  ids.
- A dropped client connection cancels the upstream call on every hop.

### Concurrency

Each machine admits at most `max_sessions` concurrent operations per engine
(the value `engine.load` already gets), queued with the same fair queue the
gateway uses for generation; a full queue answers 429 with `retry-after`.

## Part 2 - Metering

Billing and quota are counted in tokens today. An operation adds a second
usage kind beside tokens, keyed by the operation's `unit`:

- the visitor credit gate admits a call only if the caller's credit covers
  the deployment's price for one unit (`request`) or for `timeout_s`
  (`gpu_second`, settled to the measured value after the call);
- the deployment gains optional prices per operation unit, zero by default,
  so nothing is charged until an admin sets one;
- the statistics and request log screens show operations as their own rows.

An operation is never admitted with zero cost to a visitor just because it
counts no tokens.

## Part 3 - API key scopes

An API key gains an optional `scopes` list. A key with no `scopes` keeps
today's meaning for every existing route (it is not narrowed, so released
keys keep working) but does **not** open `/v1/engines/*`; engine operations
need an explicit scope:

- `engine:<code>` - every operation of that engine;
- `engine:<code>/<operation>` - one operation.

The API keys screen offers the engines and operations the network serves.

## Part 4 - Model packages in the catalog

So the Deploy screen can place an engine's models, the catalog accepts a
model package folder: a folder with a `pom-model.json` descriptor.

```json
{"format": "package", "service": "<code>", "architecture": "<name>",
 "name": "<display>", "size_bytes": 123, "files": [{"path": "model.onnx", "sha256": "..."}]}
```

- The descriptor is read only if it is at most 64 KiB.
- Every `files[].path` is relative, normalized, and must resolve inside the
  folder after symlinks are resolved; a file outside the folder rejects the
  package.
- Formats with external references (ONNX external data `location`, tokenizer
  files) are checked the same way: the catalog walks the references it knows
  and refuses one that leaves the folder; the engine plugin must apply the
  same rule when it loads, because the catalog cannot know every format.
- The package carries no layer count (`total_layers` stays `None`); the
  planner places it as one step on one machine, as a plugin service without
  `stages`.
- The Deploy screen offers the package only to a service that lists its
  `architecture` in a new optional `package_architectures` field, only on
  machines that publish that service.
- `engine.load.model_path` is the folder.
- The downloader may fetch a package (the descriptor plus its listed files,
  each checked against its `sha256`) and nothing outside that list.

## Compatibility

Every field is optional and new. A node without this design ignores
`operations` and `package_architectures`; a plugin without them is served as
today. The internal route is gated by `engine/plugin-ops-v1`. No persisted
format changes; API keys gain an optional field read as absent by older
builds.

## Security summary

| Risk | Answer |
|---|---|
| Undeclared paths reached | Only declared operations, validated names. |
| Active content on the panel's origin | `produce` allowlist, node-set headers, `nosniff`, sandbox CSP. |
| Any key reaches every engine | Explicit `engine:` scopes; unscoped keys do not open engines. |
| Free GPU for visitors | Per-operation unit and credit gate. |
| Memory exhaustion | Declared body limit enforced while reading, streamed relay, response cap, concurrency per engine. |
| Information leaks | Status and error bodies normalized. |
| A caller forges the declaration between nodes | The target checks its own running service. |
| Path traversal in model packages | Descriptor size cap, contained paths, reference walk, `sha256` per file. |

## Open questions

- Whether `gpu_second` should be measured by the node from the plugin's GPU
  process time instead of trusting the plugin's report bounded by wall time.
- Whether operations should also be exposed as MCP tools automatically.
