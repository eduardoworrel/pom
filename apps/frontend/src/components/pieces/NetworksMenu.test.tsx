// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n/provider";
import type { MembershipsView } from "../../lib/queries";
import { NetworksMenu } from "./NetworksMenu";

let view: MembershipsView | undefined;
const del = vi.fn(async () => ({}));
vi.mock("../../lib/queries", async (original) => ({
  ...(await original<typeof import("../../lib/queries")>()),
  useMemberships: () => ({ data: view }),
}));
vi.mock("../../lib/api", () => ({ api: { del: (path: string) => del(path) } }));

const own = { network_id: "own1", name: "Home", role: "admin", state: "connected" as const, peers: 2 };
const remote = (id: string, state: "connected" | "connecting" | "unreachable") => ({
  network_id: id, name: id, label: id, role: "worker", state, peers: state === "connected" ? 3 : 0,
  delegated: false, quotas: {}, inference_port: 18000, joined_at: 0, metered: false, loaded: null,
  credit: { balance_micro: null, spent_micro: 0 }, earnings_micro: null,
});

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <LocaleProvider><NetworksMenu /></LocaleProvider>
    </QueryClientProvider>,
  );
}

describe("NetworksMenu", () => {
  afterEach(cleanup);
  beforeEach(() => {
    view = undefined;
    del.mockClear();
  });

  it("is not drawn with the own network alone", () => {
    view = { own, remote: [], delegation_limited: false };
    mount();
    expect(screen.queryByTestId("topbar-networks")).toBeNull();
  });

  it("lists the own network and each membership with its state", () => {
    view = { own, remote: [remote("lab", "connected"), remote("far", "unreachable")], delegation_limited: false };
    mount();
    fireEvent.click(screen.getByTestId("topbar-networks"));
    expect(screen.getByTestId("network-own").textContent).toMatch(/Home/);
    expect(screen.getByTestId("network-lab").getAttribute("data-state")).toBe("connected");
    expect(screen.getByTestId("network-far").getAttribute("data-state")).toBe("unreachable");
  });

  it("leaves a membership after confirming", async () => {
    view = { own, remote: [remote("lab", "connected")], delegation_limited: false };
    mount();
    fireEvent.click(screen.getByTestId("topbar-networks"));
    fireEvent.click(screen.getByTestId("network-leave-lab"));
    const confirm = screen.getAllByRole("button").find((b) => /^(Leave|Sair)$/.test(b.textContent ?? "") && !b.dataset.testid);
    fireEvent.click(confirm!);
    await waitFor(() => expect(del).toHaveBeenCalledWith("/api/ui/memberships/lab"));
  });
});
