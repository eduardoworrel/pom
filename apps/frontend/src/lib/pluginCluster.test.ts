// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { clusterMachines, machinePlugin, sameRepository } from "./pluginCluster";
import type { GithubRepository, PeerView, PluginStatus } from "./types";

const URL = "https://github.com/acme/pom-plugin-x";
const status = (over: Partial<PluginStatus>) => ({ code: "x", active: true, plugin_version: "1.0.0", available_update: null, public_install: true, ...over }) as PluginStatus;
const repo = (tags: string[], url = URL) => ({
  id: "r1",
  repository_url: url,
  releases: tags.map((tag, index) => ({ release_id: `rel-${tag}`, tag_name: tag, available_for_node: true, published_at: `2026-0${9 - index}-01T00:00:00Z` })),
}) as unknown as GithubRepository;

describe("machinePlugin", () => {
  it("offers the newest compatible release to a machine without the plugin", () => {
    expect(machinePlugin("x", URL, false, [], [repo(["v1.2.0", "v1.1.0"])])).toEqual({
      kind: "ready", version: null, action: { type: "install-github", repositoryUrl: URL, version: "1.2.0", repositoryId: "r1", releaseId: "rel-v1.2.0" },
    });
    // The repository is not registered there yet: install latest, version unknown.
    expect(machinePlugin("x", URL, false, [], [])).toMatchObject({ action: { type: "install-github", version: null } });
  });

  it("updates a GitHub install that is behind and leaves a current one", () => {
    expect(machinePlugin("x", URL, false, [status({ plugin_version: "1.1.0", github_repository: URL })], [repo(["v1.2.0", "v1.1.0"])]))
      .toEqual({ kind: "ready", version: "1.1.0", action: { type: "update-github", repositoryId: "r1", releaseId: "rel-v1.2.0", version: "1.2.0" } });
    expect(machinePlugin("x", URL, false, [status({ plugin_version: "1.2.0" })], [repo(["v1.2.0"])]).action).toBeNull();
  });

  it("activates a license where a licensed plugin is missing and applies its update where it is behind", () => {
    expect(machinePlugin("x", null, true, [], []).action).toEqual({ type: "activate-license" });
    expect(machinePlugin("x", null, true, [status({ public_install: false, available_update: { version: "2.0.0", release_id: "r2" } as PluginStatus["available_update"] })], []).action)
      .toEqual({ type: "update-licensed", releaseId: "r2", version: "2.0.0" });
    expect(machinePlugin("x", null, true, [status({ public_install: false })], []).action).toBeNull();
  });

  it("matches repositories whatever their trailing slash, .git or case", () => {
    expect(sameRepository("https://github.com/Acme/X.git", "https://github.com/acme/x/")).toBe(true);
    expect(sameRepository("https://github.com/acme/x", "https://github.com/acme/y")).toBe(false);
  });
});

describe("clusterMachines", () => {
  const peer = (node_id: string, profile: string, admin_delegated?: boolean, is_self = false) =>
    ({ node_id, short_id: node_id, is_self, node: { profile, hostname: node_id, admin_delegated } }) as unknown as PeerView;

  it("lists this machine, then delegated workers, then the others greyed, never an admin", () => {
    const machines = clusterMachines([peer("me", "admin", false, true), peer("w-self", "worker", false), peer("w-del", "worker", true), peer("a2", "admin")], "admin-01");
    expect(machines).toEqual([
      { nodeId: null, name: "admin-01", withheld: false },
      { nodeId: "w-del", name: "w-del", withheld: false },
      { nodeId: "w-self", name: "w-self", withheld: true },
    ]);
  });
});
