# Plugin tools over MCP - release notes (draft, 2026-11-29)

Text for the notes of the POM release that ships plugin tools. It goes out
before any plugin release that declares tools.

## Plugins can offer tools to agents

A plugin can now list tools in its release manifest (a `tools` section), and
the node serves them over MCP (Model Context Protocol, streamable HTTP) at
`/mcp`. Any agent that speaks MCP - an external harness such as Claude Code or
opencode, or the POM Chat - can call what the installed plugins offer and hear
what they report.

- **No flood of tools.** A new MCP session sees only `pom.plugins`,
  `pom.open_plugin` and `pom.close_plugin`. A plugin's tools join the session
  when it is opened: by the model, by `/mcp?plugins=harness`, or by an
  `@harness` mention in the POM Chat.
- **Events.** A plugin can push an event (an agent finished, a build failed)
  to the sessions that opened it, and can raise a notice or a confirmation
  with buttons in the bell. The operator answers from the bell and the plugin
  receives `notification.answer`.
- **Plugin to plugin.** A plugin can call another plugin's tools through the
  node (`POST /api/plugin-host/tools/call`).
- **POM Chat.** The Chat is an MCP client of its own node: `@mentions`,
  chips for the open plugins, a confirmation before a destructive tool, event
  cards and a cap of eight tool rounds per answer.
- The harness and openmausbot plugins are the first providers.

## New key permission

`/mcp` runs code on this machine with this machine's data, so an inference key
does not open it. A key needs the **plugin tools** permission (the keys screen
checkbox, `plugin_tools` on `POST /admin/api-keys`, off by default; keys made
before stay off). The operator's panel session also opens it. The connection
key, the password header and any request from another node never do.

## Compatibility

- **Breaking: a plugin release that declares `tools` does not install on an
  earlier POM.** Releases before this one refuse manifest fields they do not
  know. Update POM first; plugin releases with tools come after. A plugin
  without the section offers no tools and is unaffected.
- Existing API keys, routes and plugins keep working. Existing keys do not
  gain the plugin tools permission.

## For plugin authors

Declare the tools in `release/manifest.json`:

```json
"tools": {
  "summary": "Talk to the pi and opencode agents",
  "list": [{ "name": "send_message", "description": "...",
             "input_schema": { "type": "object", "properties": {} },
             "destructive": false }]
}
```

Answer `rpc.tools.call` with `{content: [...], is_error?}`. **A call has 10 s**
(the plugin host serves one IPC request at a time): work that takes longer
returns a handle at once and a second tool polls it. Results are at most 1 MiB.
The `creating-pom-plugins` skill has the details.
