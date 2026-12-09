// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPluginUi, type ActivePluginUi } from "../../lib/pluginUi";

const openSettings = vi.fn();
const askClose = vi.fn();

const servicePlugin: ActivePluginUi = {
  code: "whisper.cpp",
  version: "1.0.0",
  running: true,
  on_demand: false,
  manifest: {
    schema: "pom-plugin-ui/v1",
    plugin_code: "whisper.cpp",
    display_name: { en: "Whisper" },
    menu: [{ id: "whisper.cpp", label: { en: "Whisper" }, to: "/main" }],
    routes: [{ path: "/main", screen: "main" }],
    screens: { main: { module: "ui/main.js" } },
    surface: "service",
    assets: ["ui/main.js"],
  },
};

const enginePlugin: ActivePluginUi = {
  code: "vllm",
  version: "1.0.0",
  running: true,
  on_demand: true,
  manifest: {
    schema: "pom-plugin-ui/v1",
    plugin_code: "vllm",
    display_name: { en: "vLLM" },
    menu: [],
    routes: [],
    screens: {},
    assets: [],
  },
};

const appPlugin: ActivePluginUi = {
  code: "notes",
  version: "1.0.0",
  running: true,
  on_demand: true,
  manifest: {
    schema: "pom-plugin-ui/v1",
    plugin_code: "notes",
    display_name: { en: "Notes" },
    menu: [{ id: "notes", label: { en: "Notes" }, to: "/main" }],
    routes: [{ path: "/main", screen: "main" }],
    screens: { main: { module: "ui/main.js" } },
    assets: ["ui/main.js"],
  },
};

vi.mock("./PiecesProvider", () => ({
  usePiecesOptional: () => ({
    plugins: [servicePlugin, enginePlugin, appPlugin],
    isOpen: (plugin: ActivePluginUi) => plugin.running === true,
    routeOf: (code: string) => (code === "vllm" ? null : `/${code}/main`),
    launching: null,
    busy: null,
    nameOf: (plugin: ActivePluginUi) => plugin.manifest.display_name?.en ?? plugin.code,
    entryOf: () => undefined,
    engines: new Set<string>(),
    serving: null,
    servedModel: null,
    openSettings,
    askClose,
    openMenu: () => (event: { preventDefault: () => void }) => event.preventDefault(),
    launch: vi.fn(),
    goTo: vi.fn(),
  }),
}));

import { BackgroundServicesWidget } from "./NotificationCenter";

afterEach(() => {
  cleanup();
  setPluginUi([]);
  openSettings.mockClear();
  askClose.mockClear();
});

describe("BackgroundServicesWidget", () => {
  it("lists the background apps and the service plugins, which keep their route", () => {
    setPluginUi([servicePlugin, appPlugin]);
    render(<BackgroundServicesWidget />);
    // The service plugin (whisper) and the screenless engine are here; the
    // `app` plugin with a route of its own stays off this widget.
    expect(screen.getByTestId("background-service-whisper.cpp")).toBeTruthy();
    expect(screen.getByTestId("background-service-vllm")).toBeTruthy();
    expect(screen.queryByTestId("background-service-notes")).toBeNull();
  });

  it("opens a service plugin's settings from its gear", () => {
    setPluginUi([servicePlugin]);
    render(<BackgroundServicesWidget />);
    const row = screen.getByTestId("background-service-whisper.cpp");
    fireEvent.click(row.querySelector<HTMLButtonElement>("button")!);
    expect(openSettings).toHaveBeenCalledWith("whisper.cpp");
    expect(askClose).not.toHaveBeenCalled();
  });
});
