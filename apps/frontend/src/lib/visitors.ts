/**
 * Visitors are not part of a network's cluster: they ask its models through
 * an admin and serve nothing (admin-hub routing). Every count, total and map
 * of the network's machines leaves them out, and the screens report them on
 * their own.
 */
import type { ClusterView, PeerView } from "./types";

/** A peer the network admitted as a visitor. */
export function isVisitorPeer(peer: PeerView): boolean {
  return peer.node?.profile === "visitor";
}

/** The cluster's members (admins and workers) and its visitors, apart. */
export function splitVisitors(cluster: ClusterView): { members: ClusterView; visitors: PeerView[] } {
  const visitors = cluster.peers.filter(isVisitorPeer);
  if (visitors.length === 0) return { members: cluster, visitors };
  return { members: { ...cluster, peers: cluster.peers.filter((peer) => !isVisitorPeer(peer)) }, visitors };
}
