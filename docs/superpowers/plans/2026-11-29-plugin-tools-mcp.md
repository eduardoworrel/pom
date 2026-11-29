# Plugin tools over MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugins declare tools in their release manifest; the node serves them over MCP at `/mcp` with a per-session "open plugin" filter, forwards calls to the plugin and fans out plugin events; the POM Chat and the harness plugin are the first client and the first provider.

**Architecture:** A `tools` section joins `PluginSandbox`'s neighbours in the manifest types (`crates/enterprise-protocol`), is persisted with the plugin state and feeds a registry (`crates/node/src/plugin_tools.rs`). `crates/node/src/mcp.rs` is an MCP streamable-HTTP server built on the official Rust SDK `rmcp` (its `ServerHandler` and streamable HTTP service mounted in axum) authenticated by `crate::auth::ApiKeyAuth`; a call becomes `rpc.tools.call` through `PluginManager::query_audit`, the path `plugin_ui::plugin_rpc` already uses.

**Tech Stack:** Rust (axum, `rmcp` 3.12 with the `server` and `transport-streamable-http-server` features), React/TypeScript with `@modelcontextprotocol/sdk` 1.32.2 (the Chat's client), Node.js (the harness launcher).

**Spec:** `docs/superpowers/specs/2026-11-29-plugin-tools-mcp-design.md`

## Global Constraints

- MCP through the official SDKs, never hand-written protocol code: `rmcp = "3.12"` (node), `@modelcontextprotocol/sdk` `1.32.2` (Chat). Protocol version, session header and SSE are whatever the SDK negotiates; tests assert through the SDK client, not raw JSON. Run `npm run licenses` after adding them.
- Exposed tool name: `<plugin_code>.<name>`; local names match `^[a-z][a-z0-9_]{0,47}$`.
- Built-in tools: `pom.plugins`, `pom.open_plugin {code}`, `pom.close_plugin {code}`.
- `/mcp?plugins=a,b` opens those plugins at `initialize`; calling a closed plugin's tool opens it.
- Call timeout 120 s, result at most 1 MiB, event payload at most 64 KiB.
- Docs in English, no em dashes, no machine names; never run prettier.
- Breaking change: a plugin release with `tools` needs the POM that ships this; written in the release notes.

## Review Focus

- A plugin stops or is updated while a session has it open: its tools disappear and the session gets `tools/list_changed`; a call answers an MCP error, never hangs.
- Two plugins declaring the same local name: names stay distinct through the `<code>.` prefix.
- A tool's reply that is not valid MCP content (plain JSON object): wrapped as one text block, not dropped.
- A client that never opens the SSE stream: calls still work; events are dropped for it without growing memory.
- An invalid manifest `tools` section (bad name, missing schema): the install is refused with a named reason, like a bad `sandbox`.

---

### Task 1: The manifest `tools` section

**Files:**
- Create: `crates/enterprise-protocol/src/tools.rs`
- Modify: `crates/enterprise-protocol/src/lib.rs` (module + re-export), `crates/node/src/plugins.rs:810-850` (beside `sandbox`), `crates/node/src/plugin_github.rs:39,103`, `crates/node/src/plugin_dev.rs:131,151`

**Interfaces:**
- Produces: `pub struct PluginTools { pub summary: String, pub list: Vec<PluginTool> }`, `pub struct PluginTool { pub name: String, pub description: String, pub input_schema: serde_json::Value, #[serde(default)] pub destructive: bool }`, `impl PluginTools { pub fn validate(&self) -> Result<(), String> }`; field `tools: Option<PluginTools>` on every struct that carries `sandbox`, persisted in the plugin state.

- [ ] **Step 1: Failing tests** in `tools.rs`: `a_valid_section_parses_and_validates`; `validate` refuses a name `Bad-Name` (`"invalid tool name: Bad-Name"`), a duplicate name, a `summary` over 200 chars, a non-object `input_schema`, more than 16 tools. In `plugins.rs` tests: `the_tools_section_is_kept_with_the_installed_state` (install from a manifest with `tools`, reload state, section equal).
- [ ] **Step 2: Run** `cargo test -p enterprise-protocol tools` - FAIL (module missing).
- [ ] **Step 3: Implement** the types and `validate`; thread `tools` exactly where `sandbox` flows (release manifest, GitHub manifest, dev rebuild reading `manifest.json`/`release/manifest.json`/`ui/manifest.json`); install refuses a section that fails `validate`.
- [ ] **Step 4: Run** `cargo test -p enterprise-protocol && cargo test -p node plugins::` - PASS.
- [ ] **Step 5: Commit** `plugins: tools section in the release manifest`.

### Task 2: Tool registry and call forwarding

**Files:**
- Create: `crates/node/src/plugin_tools.rs`
- Modify: `crates/node/src/main.rs` or `lib.rs` (module), `crates/node/src/plugins.rs` (accessor + change notification)

**Interfaces:**
- Consumes: `PluginTools` (Task 1), `PluginManager::query_audit(code, op, query) -> Option<Value>`.
- Produces:
  - `pub(crate) struct ToolGroup { pub code: String, pub summary: String, pub tools: Vec<PluginTool> }`
  - `pub(crate) async fn groups(plugins: &PluginManager) -> Vec<ToolGroup>` (active plugins only, sorted by code)
  - `pub(crate) async fn call(state: &GatewayState, full_name: &str, arguments: Value, caller: Caller) -> Result<Vec<Value>, ToolError>` where `Caller { profile: String, plugin: Option<String> }` and `ToolError { NotFound, NotRunning, Timeout, Failed(String) }`
  - `PluginManager::tools_changed() -> tokio::sync::broadcast::Receiver<()>` fired on activate/deactivate/update/host exit.

- [ ] **Step 1: Failing tests** (fake plugin via the existing test fixture in `plugins.rs` tests): `only_active_plugins_offer_tools`; `a_call_reaches_rpc_tools_call_with_name_and_arguments` (assert query `{"params":{"name":"send_message","arguments":{..}},"profile":..}` on `rpc.tools.call`); `a_plain_json_reply_becomes_one_text_block`; `a_reply_over_1_mib_is_an_error`; `an_unknown_tool_is_not_found`; `deactivating_fires_tools_changed`.
- [ ] **Step 2: Run** `cargo test -p node plugin_tools` - FAIL.
- [ ] **Step 3: Implement**; reply `{content:[..], is_error?}` passes through, anything else is serialized into `[{type:"text",text}]`; `tokio::time::timeout(120 s)`.
- [ ] **Step 4: Run** - PASS.
- [ ] **Step 5: Commit** `node: plugin tool registry and rpc.tools.call forwarding`.

### Task 3: The `/mcp` server with the open-plugin filter

**Files:**
- Create: `crates/node/src/mcp.rs`
- Modify: gateway router (where `chat_tools::routes()` is merged)

**Interfaces:**
- Consumes: Task 2.
- Produces: `pub(crate) fn routes() -> axum::Router<GatewayState>` with `POST /mcp`, `GET /mcp` (SSE), `DELETE /mcp`; `pub(crate) struct McpSessions` in `GatewayState` with `fn publish(&self, plugin: &str, kind: &str, payload: Value)` (used by Task 4).

- [ ] **Step 1: Failing tests** with `gateway::testkit` and a minted API key:
  - `initialize_returns_a_session_with_tools_list_changed` (an `rmcp` client over streamable HTTP connects; `capabilities.tools.listChanged == true`);
  - `a_new_session_lists_only_the_built_in_tools` (exactly `pom.plugins`, `pom.open_plugin`, `pom.close_plugin`);
  - `pom_plugins_lists_each_plugin_with_its_summary`;
  - `open_plugin_adds_its_tools_and_queues_list_changed`;
  - `the_plugins_query_opens_at_initialize` (`/mcp?plugins=fake`);
  - `calling_a_closed_plugins_tool_opens_it`;
  - `a_request_without_an_api_key_is_401`; `an_unknown_session_is_404`;
  - `a_plugin_that_stops_leaves_open_sessions_with_list_changed`.
- [ ] **Step 2: Run** `cargo test -p node mcp::` - FAIL.
- [ ] **Step 3: Implement** an `rmcp::ServerHandler` (`get_info` with tools `list_changed`, `list_tools`, `call_tool`) served by rmcp's streamable HTTP service in axum behind `ApiKeyAuth`; per session state `{open: BTreeSet<String>}` plus the session's peer for `notify_tool_list_changed` / `notify_logging_message` (sends that fail or lag are dropped, Review Focus); sessions expire after 30 min idle; tool errors map to `result.isError = true` with the reason text; `destructive` goes out as `annotations.destructiveHint`.
- [ ] **Step 4: Run** - PASS.
- [ ] **Step 5: Commit** `node: MCP server at /mcp with per-session plugin tools`.

### Task 4: Plugin events and plugin-to-plugin calls on host_api

**Files:**
- Modify: `crates/node/src/plugin_host_api.rs` (routes near `/api/plugin-host/message`, module doc), the plugin notice store in `crates/node/src/plugins.rs` (`plugin_notice` gains actions/expiry/answer), the UI route module serving plugin notices, `apps/frontend/src/components/Notifications.tsx` (+ test, i18n), `docs/subsystems/plugins-ui.md`

**Interfaces:**
- Consumes: `McpSessions::publish` (Task 3), `plugin_tools::call` (Task 2).
- Produces: `POST /api/plugin-host/event {type, payload, notify?: {title, body?, level?}}` -> `202`; when `notify` is present the node also shows it to the operator through the same path as `POST /api/plugin-host/notify` (the bell / Notification Center), so the plugin decides per event whether the person is notified. **Confirmations:** `notify` may carry `actions: [{id, label}]` (1 to 3, `id` matching `^[a-z][a-z0-9_]{0,31}$`) and `expires_in_s?` (default 900); the notice then shows those buttons in the bell (`components/Notifications.tsx`), the first answer wins, and the node delivers it to the plugin as the native event `notification.answer {notice_id, action, by}` (an expired notice delivers `action: "expired"`). New UI route `POST /api/ui/notifications/:id/answer {action}` (same-origin session, like the other bell actions); the event route answers `{notice_id}`; `POST /api/plugin-host/tools/call {name, arguments}` -> `{content, is_error?}`.

- [ ] **Step 1: Failing tests**: `an_event_reaches_sessions_that_opened_the_plugin_only` (as `notifications/message` with `params.data == {plugin, type, payload}`); `an_event_over_64_kib_is_413`; `a_plugin_calls_another_plugins_tool` (`Caller.plugin == Some(caller_code)`); `a_plugin_cannot_call_its_own_tools_through_host_api` (409, avoids self loops); `an_event_with_notify_also_reaches_the_notification_center`, `an_event_without_notify_does_not`, `answering_a_confirmation_delivers_notification_answer_once` (a second answer is 409), `an_expired_confirmation_delivers_expired`; frontend `Notifications.test.tsx`: `a plugin notice with actions shows its buttons and posts the answer`.
- [ ] **Step 2: Run** `cargo test -p node plugin_host_api` - FAIL.
- [ ] **Step 3: Implement** with `caller_code` for the host token.
- [ ] **Step 4: Run** - PASS.
- [ ] **Step 5: Commit** `plugin host api: events to MCP sessions and plugin-to-plugin tool calls`.

### Task 4b: Only this machine's operator calls its plugin tools

A plugin tool runs on this machine with this machine's data (the harness
drives its agents), so `/mcp` must not open to everyone who holds an
inference key: an inference key may have been handed to someone to use the
models. Two credentials open `/mcp`, nothing else: a key the operator minted
with the plugin-tools permission, and the operator's own panel session.

**Files:**
- Modify: `crates/node/src/backend/db.rs` (column + migration), `crates/node/src/backend/auth.rs` (new extractor), `crates/node/src/backend/admin.rs` (create key option), `crates/node/src/mcp.rs` (use the extractor), `apps/frontend/src/components/ApiKeysTable.tsx` (+ test, i18n), `docs/subsystems/http-api.md`, `docs/subsystems/security-model.md`, `crates/node/AGENTS.md`, `docs/guides/screens/` guide of the keys screen (both languages)

**Interfaces:**
- Consumes: `/mcp` routes (Task 3).
- Produces:
  - `api_keys.plugin_tools INTEGER NOT NULL DEFAULT 0 CHECK (plugin_tools IN (0,1))`, added on load to an older database (existing keys stay 0: inference only).
  - `POST /admin/api-keys` accepts optional `plugin_tools: bool` (default false); the list returns it.
  - `pub struct PluginToolsAuth` (axum extractor, `backend/auth.rs`): accepts (a) an active key of this node with `plugin_tools = 1`, or (b) the operator's administrative UI session (the `HttpOnly` cookie the panel already uses, same-origin). Refuses the connection key, inference-only keys (403 `{"error":"plugin_tools_not_allowed"}`) and any request that reached this node from another node (peer mTLS identity, the tunnel or the gateway's forwarded marker: 403 `{"error":"local_only"}`).
  - `/mcp` (GET/POST/DELETE) uses `PluginToolsAuth` instead of `ApiKeyAuth`; `/v1` is unchanged.
  - Keys screen: a "Can call this machine's plugin tools" checkbox when creating a key (off by default), a badge on such keys.
- Task 7 note: the POM Chat connects to `/mcp` with the panel session (same-origin credentials), not with the chat API key.

- [ ] **Step 1: Failing tests**: Rust `an_inference_key_cannot_open_mcp` (403 plugin_tools_not_allowed), `a_plugin_tools_key_opens_mcp`, `the_panel_session_opens_mcp`, `the_connection_key_cannot_open_mcp`, `a_request_from_another_node_is_local_only` (testkit peer identity, even with a plugin_tools key), `an_older_database_gets_plugin_tools_off`, `creating_a_key_with_plugin_tools_keeps_the_flag`; frontend `ApiKeysTable.test.tsx`: `the plugin tools checkbox is off by default and sent when checked`.
- [ ] **Step 2: Run** `cargo.sh test -p node mcp:: api_key` and the vitest file - FAIL.
- [ ] **Step 3: Implement**; the existing Task 3 tests switch to a key minted with `plugin_tools: true`.
- [ ] **Step 4: Run** - PASS (also `cargo.sh test -p node mcp::` whole module).
- [ ] **Step 5: Commit** `mcp: only plugin-tools keys and the panel session open /mcp, never from another node`.

### Task 5: Documentation and release notes (POM side)

**Files:**
- Modify: `docs/subsystems/plugins-ui.md` (new "Tools and MCP" section), `docs/subsystems/http-api.md` (`/mcp`, the two host routes), `crates/node/AGENTS.md` (or `src` folder AGENTS for the new modules), `docs/reports/2026-11-28-plugin-sandbox-release-notes.md` (breaking change line for `tools`), `.claude/skills/creating-pom-plugins/` reference (manifest section, `rpc.tools.call`, events) and template manifest (empty example commented in the reference only).

- [ ] **Step 1:** Write the sections; verify every route and field name against Tasks 1-4 code.
- [ ] **Step 2: Run** `cd apps/frontend && npm test -- src/routes/Documentation` - PASS (docs embed).
- [ ] **Step 3: Commit** `docs: plugin tools over MCP`.

### Task 6: Harness tools (plugin repo `pom-plugin-harness`)

**Files:**
- Modify: `release/manifest.json` (`tools` section), `src/lib.rs` (`rpc.tools.call` in `query_inner`), `runtime/launcher.mjs` (agent endpoints), `runtime/agents.mjs`, tests under `tests/`

**Interfaces:**
- Produces tools: `list_agents {}`, `start_agent {kind: "pi"|"opencode", task: string, name?: string}`, `send_message {agent, text}`, `read_agent {agent, since?: number}` -> `{status, output, cursor}`, `open_herdr_tab {agent}`, `stop_agent {agent}` (`destructive: true`). Summary: `"Run and follow coding agents (pi, opencode) in herdr tabs."`
- Events through `POST /api/plugin-host/event`: `agent.finished`, `agent.needs_input`, `agent.failed` with `{agent, name, summary}`. The agent decides whether the person is notified: each harness agent gets a `notify_user {title, body?, level?}` tool (pi extension / opencode tool provided by the launcher) and its call becomes an event with `notify`; besides that, `agent.needs_input` and `agent.failed` always carry `notify`, `agent.finished` only when the agent did not call `notify_user` in its last turn. Agents also get `ask_user {question, options: [string] (1-3)}`: it posts an event with `notify.actions`, blocks the agent's tool call until `notification.answer` arrives (or `expired`), and returns the chosen option; `agent.needs_input` is sent with it.

- [ ] **Step 1: Failing tests**: Rust `tools_call_forwards_to_the_launcher_and_wraps_text` (fake launcher port); node `tests/agents-api.test.mjs`: `start then read returns the pane output`, `send_message writes to the agent pane`, `stop removes the agent`, `an exit posts agent.finished`, `notify_user from an agent posts an event with notify`, `needs_input carries notify`, `ask_user returns the option the operator clicked`, `ask_user returns expired after the notice expires`.
- [ ] **Step 2: Run** `cargo test` and `node --test tests/` - FAIL.
- [ ] **Step 3: Implement**: launcher loopback routes `/agents` (GET list, POST start), `/agents/:id/message`, `/agents/:id/output?since=`, `/agents/:id/focus`, `DELETE /agents/:id`, built on the existing herdr workspace helpers; output read from the herdr pane; the Rust side maps each tool to one route and keeps TMPDIR in any child env.
- [ ] **Step 4: Run** - PASS; rebuild on the dev node and call through `curl -H "Authorization: Bearer <key>" .../mcp` (initialize, open harness, `harness.list_agents`).
- [ ] **Step 5: Commit** in the plugin repo `tools: agents over MCP`.

### Task 7: The POM Chat as MCP client

**Files:**
- Create: `apps/frontend/src/lib/mcpClient.ts`, `apps/frontend/src/components/PluginMention.tsx`, `apps/frontend/src/components/PluginEventCard.tsx`
- Modify: `apps/frontend/src/routes/Chat.tsx`, `apps/frontend/src/lib/chatStore.ts` (`ChatSession.openPlugins: string[]`), i18n `messages.csv`, `src/routes/AGENTS.md`, `docs/guides/screens/chat(.pt-BR).md`

**Interfaces:**
- Consumes: `/mcp` (Task 3).
- Produces (a thin wrapper over `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport`): `class McpClient { static connect(key: string, plugins: string[]): Promise<McpClient>; listTools(): Promise<McpTool[]>; call(name: string, args: unknown): Promise<McpResult>; open(code: string): Promise<void>; close(code: string): Promise<void>; onEvent(fn: (e: PluginEvent) => void): () => void; onToolsChanged(fn: () => void): () => void; dispose(): void }`.

- [ ] **Step 1: Failing tests** (jsdom, fetch mocked): `mcpClient.test.ts` - `connect sends initialize with the plugins query and keeps the session id`, `listTools after open includes harness.*`; `Chat.mcp.test.tsx` - `typing @ lists plugins from pom.plugins`, `picking harness saves it in the session and sends its tools`, `without a mention only the built-in tools are sent`, `a destructive tool asks for confirmation before calling`, `an event from an open plugin renders a card`.
- [ ] **Step 2: Run** `npx vitest run src/lib/mcpClient.test.ts src/routes/Chat.mcp.test.tsx` - FAIL.
- [ ] **Step 3: Implement**: the Chat merges MCP tools with the existing `/v1/pom/tools` image tools in the same tool-call loop; names with `.` are sent to the model as `harness__send_message` and mapped back (OpenAI names forbid `.`).
- [ ] **Step 4: Run** the tests and `npm run build` - PASS.
- [ ] **Step 5: Commit** `chat: plugin tools through MCP with @mentions and event cards`.

### Task 8: OpenMausBot both ways (plugin repo `pom-plugin-openmausbot`)

OpenMausBot already speaks MCP (connectors, the `openmausbot mcp` verb) and
has a headless CLI (`run`, `wait`, `send`, `events`, `team`), so both
directions need no new POM contract:

- **Harness to OpenMausBot:** OpenMausBot offers tools; a harness agent (or
  any MCP client) calls them.
- **OpenMausBot to harness:** the plugin registers the node's `/mcp?plugins=harness`
  as an MCP connector in OpenMausBot's config, with a node-minted API key, so
  its bots call `harness.*` tools. The plugin also keeps one MCP session open
  with `harness` and posts `agent.finished` / `agent.needs_input` /
  `agent.failed` into the room that started that agent.

**Files:**
- Modify: `release/manifest.json` (`tools`), `src/lib.rs` (`rpc.tools.call`), `src/installer.rs` (POM MCP connector in OpenMausBot's config), new `src/pom_mcp.rs` (rmcp client session to the node, event relay), `tests/`

**Interfaces:**
- Consumes: `/mcp` (Task 3), harness tools and events (Task 6), `POST /api/plugin-host/event` (Task 4).
- Produces tools: `list_bots {}`, `list_rooms {}`, `send {bot, text, room?}` (OpenMausBot's `send`), `run {bot, task}` -> `{run_id}` (`run` without waiting), `read_room {room, since?}` -> `{messages, cursor}`, `wait_run {run_id, timeout_s?: max 110}`. Summary: `"Talk to a team of AI bots in OpenMausBot rooms."` Events: `room.message` `{room, bot, text}` for messages addressed to the caller.
- Ruling: the node API key for the connector is minted by the plugin through host_api at configure time; if no such route exists, the operator pastes one in the plugin preferences (`pom_api_key`, secret) - decide in implementation and note it.

- [ ] **Step 1: Failing tests**: Rust `tools_call_send_runs_the_cli_with_bot_and_text` (fake CLI on PATH), `the_installer_writes_the_pom_mcp_connector` (config contains the `/mcp?plugins=harness` URL and the bearer), `a_harness_event_is_posted_to_its_room` (fake MCP server emitting `notifications/message` with `{plugin:"harness",type:"agent.finished",payload:{agent}}` and a recorded agent->room map).
- [ ] **Step 2: Run** `cargo test` - FAIL.
- [ ] **Step 3: Implement** with the CLI for each tool (TMPDIR kept in the child env), `rmcp` client for the session, agent->room map kept in the plugin's data folder.
- [ ] **Step 4: Run** - PASS; on the dev node: a bot asks for a coding task, `harness.start_agent` runs, the finish lands in the room.
- [ ] **Step 5: Commit** in the plugin repo `tools: OpenMausBot over MCP, both ways`.
