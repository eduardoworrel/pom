import { describe, expect, it } from "vitest";
import { isPluginManagementPath, withPluginTarget } from "./pluginTarget";

describe("plugin target", () => {
  it("retargets only the management calls", () => {
    expect(isPluginManagementPath("/api/ui/plugins")).toBe(true);
    expect(isPluginManagementPath("/api/ui/plugins/activate")).toBe(true);
    expect(isPluginManagementPath("/api/ui/plugins/github-repositories/r1/install")).toBe(true);
    expect(isPluginManagementPath("/api/ui/plugins/base/preferences")).toBe(true);
    expect(isPluginManagementPath("/api/ui/plugins/base/update/apply")).toBe(true);
    expect(isPluginManagementPath("/api/ui/plugins/ui")).toBe(false);
    expect(isPluginManagementPath("/api/ui/plugins/events")).toBe(false);
    expect(isPluginManagementPath("/api/ui/plugins/base/proxy/index.html")).toBe(false);
    expect(isPluginManagementPath("/api/ui/plugins/base/rpc/op")).toBe(false);
    expect(isPluginManagementPath("/api/ui/plugins/base/open")).toBe(false);
    expect(isPluginManagementPath("/api/ui/plugin-catalog")).toBe(false);
    expect(isPluginManagementPath("/api/ui/models")).toBe(false);
  });

  it("adds the node_id only with a target", () => {
    expect(withPluginTarget("/api/ui/plugins", null)).toBe("/api/ui/plugins");
    expect(withPluginTarget("/api/ui/plugins", "abc")).toBe("/api/ui/plugins?node_id=abc");
    expect(withPluginTarget("/api/ui/plugins/x/refresh?a=1", "abc")).toBe("/api/ui/plugins/x/refresh?a=1&node_id=abc");
    expect(withPluginTarget("/api/ui/plugins/ui", "abc")).toBe("/api/ui/plugins/ui");
  });
});
