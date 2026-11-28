import { describe, expect, it } from "vitest";
import { adminMayManage, delegatedWorkers, withholdsManagement } from "./adminDelegation";
import type { PeerView } from "./types";

const peer = (is_self: boolean, profile: string | null, admin_delegated?: boolean) =>
  ({ is_self, node: profile ? { profile, admin_delegated } : null }) as unknown as PeerView;

describe("admin delegation", () => {
  it("lets an admin manage itself, admins and delegated workers only", () => {
    expect(adminMayManage(peer(true, "worker", false))).toBe(true);
    expect(adminMayManage(peer(false, "admin"))).toBe(true);
    expect(adminMayManage(peer(false, "worker", true))).toBe(true);
    expect(adminMayManage(peer(false, "worker", false))).toBe(false);
    expect(adminMayManage(peer(false, "worker"))).toBe(false);
    expect(adminMayManage(peer(false, "visitor", true))).toBe(false);
    expect(adminMayManage(peer(false, null))).toBe(false);
    expect(adminMayManage(null)).toBe(false);
  });

  it("withholds only on a worker known not to delegate", () => {
    expect(withholdsManagement(peer(false, "worker", false))).toBe(true);
    expect(withholdsManagement(peer(false, "worker"))).toBe(true);
    expect(withholdsManagement(peer(false, "worker", true))).toBe(false);
    expect(withholdsManagement(peer(true, "worker", false))).toBe(false);
    expect(withholdsManagement(peer(false, "admin"))).toBe(false);
    expect(withholdsManagement(peer(false, null))).toBe(false);
    expect(withholdsManagement(undefined)).toBe(false);
  });

  it("lists only the other machines that delegated", () => {
    const peers = [peer(true, "worker", true), peer(false, "worker", true), peer(false, "worker", false), peer(false, "admin")];
    expect(delegatedWorkers(peers)).toEqual([peers[1]]);
  });
});
