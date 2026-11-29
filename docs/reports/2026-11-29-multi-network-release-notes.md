# Multi-network membership - release notes (draft, 2026-11-29)

Text for the notes of the POM release that ships multi-network membership
(plan `docs/superpowers/plans/2026-11-28-multi-network-membership.md`, task
7.3). **This release breaks compatibility with earlier builds**: read
"Update every machine together" first.

## Update every machine together

This release speaks network protocol 2; earlier builds speak protocol 1. The
two cannot work together, so they now refuse each other cleanly instead of
failing halfway:

- a node does not admit a peer on another protocol and lists it on
  **Participants** under "Machines on another release";
- a network refuses a join request from another protocol before any admin
  decides (`incompatible_protocol`);
- **POM Cloud** greys out a network on another protocol, marked "Needs a
  newer POM" or "Runs an older POM", with no join button.

Update the admins and their members in the same window. A machine left on
the earlier release keeps running its own network but drops out of the
updated one until it updates.

## Your network stays on while you join others

Every machine keeps its own network running at all times. Joining another
network no longer puts your own one in standby and needs no restart: the
joined network runs beside yours, and you can be in several at once, as a
worker in some and a visitor in others. Leaving one takes effect at once and
touches neither your own network nor the others, including requests in
flight there.

A machine that was in another network through the old standby is migrated
on its first start: that network becomes a membership and its own network
comes back as it was. Nothing to do.

- **Networks icon** in the top bar: your network and each one you joined,
  with role, state and machines, and **Leave**.
- **POM Cloud** is the new name of the Networks entry: finding, joining and
  leaving networks.
- **My Machine > Other networks**: per network where this machine is a
  worker, a VRAM limit, a disk limit and whether that network's admins may
  manage it; credit left and spent per network, with a total.
- **Network Chat** has a network choice: each joined network keeps its own
  Chat (main room only).

## Using models of other networks

`/v1/models` lists, after your own, the models of every network you joined,
named `model@network` (the network's name, or name and short id when two
share it), with `x_pom.network`, `x_pom.network_id` and `x_pom.status`
(`available` or `unreachable`). Send that id as `model` and the request goes
through that network, charged there when it charges visitors. A `model`
naming a network you are not in is refused with `unknown_network` (or
`ambiguous_network` when the name matches two), and one whose network is not
connected right now with `503 network_unreachable` or `no_entry_node`. Access is not transitive: a network's members cannot use the
networks you joined through you (`403 not_transitive`).

The Chat's model picker shows them as **network - model**, greyed when the
network cannot be reached.

## Workers in several networks

A worker serves each network it joined from its own runtime and inference
port, so one machine can hold slices of different networks at once.

- **No preemption**: a deploy of your own network that does not fit because
  other networks' slices hold the memory is refused
  (`409 remote_slices_in_the_way`) and names them; unload one from My Machine.
  Nothing unloads by itself.
- **Quotas**: a deploy from another network past its VRAM limit is refused
  (`409 membership_quota_exceeded`); a download past its disk limit too.
- **Files**: a model another network's admin downloads is marked as that
  network's; that network may delete only its own files, and your operator
  is warned before deleting one. Leaving keeps the files.
- **Delegation limit**: with two or more networks managing the machine, their
  admins may only start model downloads on it.
- **Privacy**: nothing about the networks you joined appears in what your own
  network sees of this machine, and process logs about them are not sent to
  your own network's admins.

## For integrators

- Node-to-node calls name their network in the `x-<slug>-network` header; a
  call without it belongs to the receiver's own network.
- `GET /api/ui/memberships`, `PUT /api/ui/memberships/{id}` (quotas,
  delegation), `DELETE /api/ui/memberships/{id}` (leave) and
  `POST /api/ui/memberships/{id}/unload` are the local operator's only.
- `/health` and `/api/ui/node` carry `network_protocol`; `/api/ui/cluster`
  carries `incompatible_peers`; directory entries carry `protocol`.
- A new own network's cluster id is its name plus a random suffix, so two
  machines with the same hostname no longer collide. Existing networks keep
  theirs.

## Known limits

- Earnings as a worker are not recorded on the machine yet; My Machine shows
  them as not recorded. Credit totals are in one unit.
- The networks icon does not show pending, banned or out-of-credit states.
- Plugin inference engines meter with the own network's settings.
- All networks share the machine's `pom.db` and model cache; VRAM accounting
  of the GPU arbiter and the KV budget is per machine.
- Log lines from a joined network's runtime background tasks (model load,
  its inference server) can still reach your own network's admins.
- Verified on three sealed CPU nodes
  (`docs/reports/2026-11-29-multi-network-live-run.md`); not yet over the
  internet between real machines or on GPUs under quota pressure.
