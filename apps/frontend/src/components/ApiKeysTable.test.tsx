// @vitest-environment jsdom
/**
 * The keys screen: a new key opens this machine's plugin tools only when the
 * operator ticks the option, and the list marks the keys that do.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../i18n/provider";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  keys: [] as unknown[],
  refetch: vi.fn(),
}));

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: { post: mocks.post, del: vi.fn() },
}));
vi.mock("../lib/queries", async (original) => ({
  ...(await original<typeof import("../lib/queries")>()),
  useApiKeys: () => ({ data: mocks.keys, isLoading: false, isError: false, isFetching: false, refetch: mocks.refetch }),
  useNode: () => ({ data: { node_id: "n1" } }),
  useCluster: () => ({ data: { peers: [] } }),
}));
vi.mock("../lib/profile", async (original) => ({
  ...(await original<typeof import("../lib/profile")>()),
  useProfile: () => ({ profile: "admin", secondary: false }),
}));
vi.mock("../lib/toast", () => ({ useToast: () => ({ success: vi.fn(), fromError: vi.fn() }) }));

const { ApiKeysTable } = await import("./ApiKeysTable");

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LocaleProvider initialLocale="en">
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <ApiKeysTable />
        </MemoryRouter>
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

const issued = (pluginTools: boolean) => ({
  id: "k", key: "sk-pom-secret", key_hint: "sk-pom…cret", label: "harness", node_id: "n1",
  active: true, created_at: new Date().toISOString(), plugin_tools: pluginTools,
});

const openCreate = () => fireEvent.click(screen.getAllByText("Create token")[0].closest("button") as HTMLButtonElement);
const submit = () => {
  const buttons = screen.getAllByText("Create token").map((node) => node.closest("button") as HTMLButtonElement);
  fireEvent.click(buttons[buttons.length - 1]);
};

afterEach(() => {
  cleanup();
  mocks.post.mockReset();
  mocks.keys = [];
});

describe("ApiKeysTable", () => {
  it("the plugin tools checkbox is off by default and sent when checked", async () => {
    mocks.post.mockResolvedValue(issued(false));
    mount();
    openCreate();
    const option = screen.getByTestId("key-plugin-tools-option") as HTMLInputElement;
    expect(option.checked).toBe(false);
    submit();
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty("plugin_tools");

    mocks.post.mockResolvedValue(issued(true));
    openCreate();
    fireEvent.click(screen.getByTestId("key-plugin-tools-option"));
    submit();
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post.mock.calls[1][1]).toMatchObject({ plugin_tools: true });
  });

  it("marks the keys that open the plugin tools", () => {
    mocks.keys = [issued(true), { ...issued(false), id: "other", label: "models" }];
    mount();
    expect(screen.getAllByTestId("key-plugin-tools")).toHaveLength(1);
  });

  it("turns the plugin tools on for an existing key and refreshes the list", async () => {
    mocks.keys = [issued(false)];
    mocks.post.mockResolvedValue({ ...issued(true) });
    mount();
    const toggle = screen.getByTestId("key-plugin-tools-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/admin/api-keys/k/plugin-tools", { enabled: true }));
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled());
  });

  it("turns the plugin tools off for a key that has them", async () => {
    mocks.keys = [issued(true)];
    mocks.post.mockResolvedValue({ ...issued(false) });
    mount();
    const toggle = screen.getByTestId("key-plugin-tools-toggle") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/admin/api-keys/k/plugin-tools", { enabled: false }));
  });

  it("offers no toggle on a revoked key", () => {
    mocks.keys = [{ ...issued(true), active: false }];
    mount();
    expect(screen.queryByTestId("key-plugin-tools-toggle")).toBeNull();
  });
});
