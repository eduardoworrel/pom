// @vitest-environment jsdom
import { Network, Settings } from "lucide-react";
import { describe, expect, it } from "vitest";
import { isInApp, systemApps } from "./systemApps";

describe("systemApps", () => {
  it("gathers My Network and Settings into one Settings app with both menus as panes", () => {
    const apps = systemApps([
      { labelKey: "nav.models", icon: Network, to: "/models" },
      { labelKey: "nav.network", icon: Network, children: [{ labelKey: "nav.networkInfo", to: "/config/network" }] },
      { labelKey: "nav.settings", icon: Settings, children: [{ labelKey: "nav.about", to: "/config/about" }] },
    ]);
    expect(apps.map((app) => app.key)).toEqual(["models", "nav.settings"]);
    const settings = apps[1];
    expect(settings.to).toBe("/config/network");
    expect(settings.panes?.map((pane) => pane.labelKey)).toEqual(["nav.network", "nav.settings"]);
    expect(isInApp(settings, "/config/about")).toBe(true);
    expect(isInApp(settings, "/config/network/participants")).toBe(true);
    expect(isInApp(settings, "/config/my-keys")).toBe(false);
  });
});
