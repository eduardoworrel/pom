# Spec: Multi-network membership (no restart, no standby)

Date: 2026-11-28. Status: **proposed** - all decisions (sections 10 and 11) were taken with
the operator; ready for an implementation plan.

- Problem: a node runs exactly one network at a time. Joining another network
  puts the own network in standby (`backend/webui/standby.rs`), rewrites the
  network-owned part of `pom.json` and restarts the process
  (`lobby.rs` "joining the network and restarting", `lifecycle.rs` leave). A
  node can therefore talk to a single remote network, as a visitor or worker.
- Decision: the **own network is always on** (single node or cluster) and the
  node holds any number of **remote memberships**, each as `visitor` or
  `worker`, joined and left **without a restart**. The UI shows them behind a
  network icon in the top bar; the model picker merges the models of every
  membership, prefixed with the network that will serve them. The dock item
  "Network" becomes "<brand> Cloud".
- Invariants kept: `node_id` is the node's only key; mutual TLS between nodes;
  the trust chain names admins only and roles travel in roster vouches; API
  keys never leave the minting node; no weight travels between nodes; the
  pipeline's order is the layers' order; `frame/v1-batch` compatibility;
  the compatibility policy (no unannounced break).

---

## 1. Today's baseline

- **One network per process.** `backend/auth.rs` keeps `MEMBER_ORACLE`, a
  single `Arc<Network>` "set once by the binary; one node per process". Every
  membership check on peer and inference routes (`is_member_key`,
  `visitor_must_delegate`) asks it.
- **One copy of the network-owned config.** `Config` holds one
  `connection_key`, one `profile: NodeProfile` (`admin|worker|visitor`), one
  `admin_delegated`; one trust document (`config::admin_trust_path()`), one
  roster, one `<config>.last-slice.json`.
- **Network policy is applied process-wide.** `NetworkSettings.relay_policy`
  shapes the single iroh endpoint's relay map (`network/discovery.rs`,
  `apply_relay_policy`).
- **Standby.** `standby.rs` saves the own network's config and trust document
  while a foreign one occupies the slots, and restores them on leave.
- What is already per host network: the visitor's spend ledger `x402_spend`
  (`payments.md`, "The visitor's side").

The restart is the cheap way to swap the single network context. Removing it
means holding N contexts at once; that is the core of this spec.

## 2. Model: memberships

`Config` gains a `memberships` structure (new, optional in the file):

```text
own:     { network_id, name, connection_key, trust, roster, settings }   # always present
remote:  [ { network_id, display_name, role: visitor|worker,
             connection_key, trust (cached chain), roster vouch of self,
             delegated: bool, quotas: {vram, disk}, joined_at, state } ]
```

- The own network's role is what the trust chain says (principal or admin);
  `NodeProfile` stops being a property of the machine and becomes a property
  of a membership.
- **`network_id` is the principal's trust-chain anchor key**, never the name.
  Names collide; the anchor survives principal transfers. The UI shows the
  name and disambiguates collisions with a short id suffix (`Lab (a3f9)`).
- Each membership owns its connection key, trust chain, roster cache, Chat,
  lobby thread, logs replication target, metering and payments ledger.
- The standby file is retired (section 9 covers migration).

## 3. Rules on joining

1. One membership per `network_id`: a node cannot be both visitor and worker
   in the same network. Changing role is leave + rejoin.
2. A node cannot join its own network as a remote member (its anchor matches
   `own.network_id`).
3. A node already admitted under any role to a network refuses a second join
   request to it.
4. "Validator" is not a new role: it is a worker membership that re-runs
   sampled work, as defined in `2026-11-10-validators-design.md`. Validating
   for several networks is several worker memberships.
5. A ban or a leave affects only that membership. Leaving makes that network's
   principal rotate that network's connection key, nothing else.

## 4. Network context on every call

Every peer call and every inference session names the network it belongs to.

- Peer HTTP/QUIC calls carry the target `network_id` in a new optional header
  (older nodes omit it; absence means "the network we share", which for an
  older node is unambiguous because it belongs to one).
- Inference sessions carry `network_id` as an optional field of the session
  setup, not of the per-step frame (`frame/v1-batch` unchanged).
- `MEMBER_ORACLE` becomes a registry `network_id -> Arc<Network>`; checks run
  against the context the call names. A member of B can never drive layers
  this node serves for A.
- One `node_id` and one TLS certificate for every network (decision 1); the
  verifier accepts a peer if it is a member of the network the call names.

## 5. Routing and isolation

- **No transitive access** (decision 6). The combined model list is visible
  only to requests authenticated by this node's own API keys and to its own
  UI. A request that reached this node through delegation from a visitor or
  worker of the own network sees only the own network; the gateway refuses to
  forward it to a remote membership (`403 not_transitive`).
- A visitor membership delegates to that network's admin entry nodes exactly
  as today (`delegation.rs`); nothing about admin-hub routing changes inside a
  network.
- A worker membership serves layers for that network and delegates its own
  generation requests to that network's entry nodes.
- Logs, audit, metering, earnings and the x402 ledger of a request go only to
  the network that served it.

## 6. Transport, discovery, relays

- One UDP port and one iroh endpoint. Announces carry `network_id`; a node
  admits an announce into the `peers` table of that network only. A visitor's
  announce still goes only to that network's admins.
- LAN broadcast is scoped by `network_id`; two networks on one LAN do not see
  each other's members.
- **Relay policy conflicts** (A says `none`, B says `all`): the endpoint's
  relay map is the union allowed by any membership, and each connection is
  checked against its own network's policy before use. A connection for A is
  never routed through a relay A's policy disallows. `--no-iroh` and
  `admin_exposure` stay machine settings.

## 7. Worker in several networks

- **The own network has priority** on GPU, VRAM and disk (decision 3). Each
  remote worker membership has a VRAM and disk quota set by the local operator
  (My Machine). A deploy beyond the quota is refused with
  `membership_quota_exceeded`; the own network **never unloads** a remote
  slice. When an own-network deploy does not fit because remote slices hold
  the memory, the deploy is refused and the local operator is warned (UI and
  the deploy error name the remote slices in the way); the operator unloads
  one by hand, and that network replans.
- Files are tagged with the membership that downloaded them; deleting or
  evicting respects the owner.
- `<config>.last-slice.json` becomes one journal per membership
  (`<config>.last-slice.<network_id>.json`), still promoted to `serving` only by
  the `/health` watcher. The old file is read as the own network's journal.
- `gpu_arbiter`, idle unload and KV budgets account per membership.
- **Delegation** (decision 5): `delegated` is per membership. While the node
  has two or more memberships with delegation, remote admins may only start
  model downloads; plugin management stays with the local operator. With one,
  today's behavior holds.

## 8. Interface

- **Top bar network icon** (wifi-like): lists the own network and each
  membership with role and state - connecting, connected, pending approval,
  unreachable, banned, out of credit - and actions: leave, open Chat, Credit.
- **Model picker**: one list of every model served by the own network and
  every membership, each labeled `<network> - <model>`. Each entry carries that
  network's capabilities (context, tools, vision) and price from its own
  `/v1/models`. Offline, out-of-credit and pending entries are greyed, not
  hidden. The same model in several networks appears once per network.
- **Dock**: "Network" becomes "<brand> Cloud" via i18n, the name from
  `brand.json` (never a literal product name). It is where the node joins and
  leaves other networks. Its guide in `docs/guides/` is updated.

## 9. API and compatibility

- **Model selection** (decision 4): `model@network` (network by name, or by
  short id when names collide), or the optional `x_pom.network` field. A bare
  model id resolves to the own network first, then to a unique remote match,
  else `400 ambiguous_model` listing the choices. Existing clients keep
  working. `/v1/models` lists `id@network` entries plus the own network's bare
  ids.
- **Migration on load**: a `pom.json` with `profile=visitor|worker` and a
  standby file becomes `own` = the standby network and `remote[0]` = the
  current one with its role. Without standby, `profile=admin` becomes `own`.
  The old fields are still read; the new form is written.
- **Mixed versions**: remote admins on older builds see an ordinary
  single-network member, because the network context travels only in new
  optional fields and announces are per network. This must be covered by a
  test before release.

## 10. Decisions taken

1. One identity across networks. Admins of different networks can correlate
   the machine; documented in `security-model.md`, "Known limits".
2. "Validator" = worker (per `2026-11-10-validators-design.md`); no new role.
3. Own network has priority; per-membership VRAM/disk quotas.
4. `model@network` plus `x_pom.network`; bare ids resolve own-first.
5. Delegation limited to downloads when in two or more delegated memberships.
6. No transitive access, ever.
7. **Delivered in one release** (visitor and worker multi-membership
   together). It replaces the profile/standby model, so the release notes
   carry the migration.

## 11. Further decisions

8. No preemption: the own network warns the local operator and never
   unloads a remote slice by itself; unloading is manual (section 7).
9. No limit on the number of remote memberships per machine.
10. Remote memberships are visible to the local operator only: no network,
    the own one included, learns which other networks the machine belongs to.
11. Earnings are shown per membership, plus a total on My Machine for the
    local operator, summed per credit unit (no conversion between networks).

## 12. Documentation to update when implemented

`security-model.md` (roles become per membership, known limits),
`p2p-network.md` (announces and relays per network), `deployment.md`
(per-membership journals and quotas), `http-api.md` (`model@network`,
network header), `web-ui.md` and `docs/guides/` (top bar icon, <brand>
Cloud), `payments.md`, the root `AGENTS.md` invariants on the own network and
standby, and the folder `AGENTS.md` of `backend/webui/`.
