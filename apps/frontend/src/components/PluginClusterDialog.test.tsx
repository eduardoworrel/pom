// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../i18n/provider";
import { PluginClusterDialog } from "./PluginClusterDialog";

const URL = "https://github.com/acme/pom-plugin-x";
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../lib/api", () => ({ api: { get: mocks.get, post: mocks.post } }));

const repo = { id: "r1", repository_url: URL, releases: [{ release_id: "rel2", tag_name: "v1.2.0", available_for_node: true, published_at: "2026-11-01T00:00:00Z" }] };
// This machine is current; gpu-box runs 1.1.0; rack-3 has nothing.
const plugins: Record<string, unknown[]> = {
  self: [{ code: "x", active: true, plugin_version: "1.2.0", public_install: true, available_update: null }],
  gpu: [{ code: "x", active: true, plugin_version: "1.1.0", public_install: true, available_update: null }],
  rack: [],
};
const target = (path: string) => new URLSearchParams(path.split("?")[1] ?? "").get("node_id") ?? "self";

function mount() {
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve(path.startsWith("/api/ui/plugins/github-repositories") ? (target(path) === "rack" ? [] : [repo]) : plugins[target(path)]),
  );
  mocks.post.mockImplementation((path: string) => Promise.resolve(path.endsWith("/github-repositories?node_id=rack") ? repo : {}));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LocaleProvider initialLocale="en">
        <PluginClusterDialog
          open
          code="x"
          name="X"
          repositoryUrl={URL}
          requiresLicense={false}
          machines={[
            { nodeId: null, name: "admin-01", withheld: false },
            { nodeId: "gpu", name: "gpu-box", withheld: false },
            { nodeId: "rack", name: "rack-3", withheld: false },
            { nodeId: "own", name: "own-box", withheld: true },
          ]}
          onClose={() => undefined}
        />
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PluginClusterDialog", () => {
  it("shows each machine's version and installs or updates the checked ones at once", async () => {
    mount();
    expect(await screen.findByText("Installed: 1.1.0")).toBeTruthy();
    expect(screen.getByText("Up to date")).toBeTruthy();
    expect(screen.getByText("Update to 1.2.0")).toBeTruthy();
    expect(await screen.findByText("Install latest")).toBeTruthy();
    expect(screen.getByText("Not delegated: its operator manages its plugins")).toBeTruthy();
    // The greyed worker cannot be checked; this machine has nothing to do.
    expect((screen.getByLabelText("Select own-box") as HTMLInputElement).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Select gpu-box"));
    fireEvent.click(screen.getByLabelText("Select rack-3"));
    fireEvent.click(screen.getByTestId("plugin-cluster-apply"));
    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/github-repositories/r1/install?node_id=gpu", { release_id: "rel2" });
      expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/github-repositories?node_id=rack", { repository_url: URL });
      expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/github-repositories/r1/install?node_id=rack", { release_id: "rel2" });
    });
    expect(mocks.post.mock.calls.some(([path]) => !String(path).includes("node_id="))).toBe(false);
  });

  it("installs from a repository the machine already registered, without registering it again", async () => {
    plugins.self = [];
    try {
      mount();
      fireEvent.click(await screen.findByLabelText("Select admin-01"));
      fireEvent.click(await screen.findByText("Install 1.2.0", { selector: "[data-testid='plugin-cluster-row-self'] *" }));
      await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/github-repositories/r1/install", { release_id: "rel2" }));
      expect(mocks.post).not.toHaveBeenCalledWith("/api/ui/plugins/github-repositories", expect.anything());
    } finally {
      plugins.self = [{ code: "x", active: true, plugin_version: "1.2.0", public_install: true, available_update: null }];
    }
  });

  it("uses the machine's own registration when registering is refused as a duplicate", async () => {
    mount();
    // rack-3 read no repository, but registers it meanwhile.
    mocks.post.mockImplementation((path: string) =>
      path === "/api/ui/plugins/github-repositories?node_id=rack" ? Promise.reject(new Error("this GitHub repository was already registered")) : Promise.resolve({}),
    );
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/api/ui/plugins/github-repositories") ? [repo] : plugins[target(path)]),
    );
    fireEvent.click(await screen.findByText("Install latest"));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/github-repositories/r1/install?node_id=rack", { release_id: "rel2" }));
  });

  it("uninstalls from the checked machines behind a confirmation", async () => {
    mount();
    await screen.findByText("Installed: 1.1.0");
    // An installed, current machine is selectable for uninstalling.
    fireEvent.click(screen.getByLabelText("Select admin-01"));
    fireEvent.click(screen.getByLabelText("Select gpu-box"));
    fireEvent.click(screen.getByTestId("plugin-cluster-uninstall"));
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Uninstall" }));
    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/x/deactivate");
      expect(mocks.post).toHaveBeenCalledWith("/api/ui/plugins/x/deactivate?node_id=gpu");
    });
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });
});
