# Plugin sandbox - live run on a cluster node and on macOS (2026-11-28)

The sandbox of `docs/superpowers/specs/2026-11-27-plugin-sandbox-design.md`
run for real: Linux on the development cluster's GPU node (Docker, kernel 7.0,
Landlock ABI 6+), macOS on an Apple Silicon laptop (macOS 27). It closes the
"live run" item of phase 2 and checks phase 3.

## Linux, on the cluster node

Each plugin got a `sandbox` section in its release manifest, was rebuilt with
the node's development rebuild and opened again. In every case the host ran
with `NoNewPrivs: 1` and a seccomp filter, the policy in `POM_PLUGIN_SANDBOX`,
and the node logged "sandbox extra layer unavailable, baseline only": the
container does not allow unprivileged user namespaces, so the level is
`baseline` (the extra layer needs the Docker opt-in of
`packaging/docker/README.md`).

| Plugin | Sandbox | What was seen working |
|---|---|---|
| base | loopback, no GPU | screen, notifications |
| vllm | internet, GPU, `read_paths` = the engine runtime | model loaded, `torch.compile`, CUDA graphs, KV cache on the GPU |
| goose | internet | `goose serve` answering `/status` |
| harness | internet | terminal, launcher; pi and opencode after the TMPDIR fix |
| openmausbot | internet | the Node server up |
| code-server | internet | code-server up, its IPC sockets in the plugin's `TMPDIR` |
| hugging-face, ghostly, jev, deepseek-harness, hermes | internet | host and servers up |
| imagestudio | internet, GPU | ComfyUI "Starting server" |
| avalon | internet, GPU, `read_paths` = the engine runtime | host up (no model loaded) |

No permission error in the node's log after the fixes below.

### What it found

- **`TMPDIR` lost by child processes.** `/tmp` is out of reach and the node
  points `TMPDIR` into the plugin's home, but a plugin that starts a child with
  a cleared environment keeping only `PATH` and `HOME` sends the child back to
  `/tmp`: Triton's `gcc` under vLLM ("Cannot create temporary file in /tmp/:
  Permission denied") and pi's `jiti` cache in the harness terminal (`EACCES`
  on `/tmp/jiti`). Fixed in `pom-plugin-vllm`, `pom-plugin-goose`,
  `pom-plugin-harness` (launcher and agent detection), `pom-plugin-code-server`
  (supervisor and launcher) and `pom-plugin-avalon`; the rule is now in the
  `creating-pom-plugins` skill.
- **A running plugin keeps its old process.** After a rebuild the card read
  "Sandbox declared" until the plugin was closed and opened again; the
  documentation of the badge now says so.
- **An engine runtime outside the plugin's folders needs `read_paths`.** In a
  development rebuild vLLM, Strata and Avalon run their runtime from the
  mounted source (`build/runtime`); a released plugin unpacks it into its own
  folder and needs nothing.
- **The logs plugin keeps `logs.db` in the node's data folder** (beside
  `POM_PLUGIN_DB`), which the sandbox does not grant. It is not sandboxed until
  that file moves into its home (open decision).

## macOS

`cargo test -p pom-plugin-host --test sandbox` with the Seatbelt profile: a
legacy plugin runs unconfined; a sandboxed one reads the system, writes its
home and the workspace, and is refused the node's secret file, another
plugin's folder, a signal to a process outside and `ptrace`. Not yet run: a
real plugin with Metal through a node built for macOS.

`tree::tests::a_detached_grandchild_ends_with_the_host` fails on macOS; it
does not touch the sandbox and was not investigated here.
