// @vitest-environment jsdom
/**
 * Audio models outside the Deploy screen: the Dashboard's strip (which
 * machines serve each one, Undeploy for an admin behind a confirmation) and
 * the Models screen's Audio tab (the network's whisper files).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioDashboardStrip, AudioModelTable, audioCatalogOf, type AudioDeployment } from "./AudioDeployStudio";
import { LocaleProvider } from "../i18n/provider";
import { ToastProvider } from "../lib/toast";

const deployment: AudioDeployment = {
  deploy_id: "aud-1",
  name: "ggml-base",
  file: "ggml-base.bin",
  recorded: true,
  serving: true,
  replicas: [
    { node_id: "a", hostname: "atena", status: "ready", in_flight: 2 },
    { node_id: "b", hostname: "zeus", status: "loading", in_flight: null },
  ],
};

const whisper = { size: "base", multilingual: true };

function reply(body: unknown) {
  return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) };
}

function stubApi(routes: Record<string, unknown>) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      const key = Object.keys(routes).find((path) => url.includes(path));
      return reply(key ? routes[key] : {});
    }),
  );
  return calls;
}

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LocaleProvider initialLocale="en">
        <ToastProvider>{node}</ToastProvider>
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

describe("AudioDashboardStrip", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows each deployment with every machine's state and calls in flight", async () => {
    stubApi({ "/api/ui/audio-deployments": { deployments: [deployment] } });
    mount(<AudioDashboardStrip isAdmin={false} />);
    const card = await screen.findByTestId("dashboard-audio-card");
    expect(card.textContent).toContain("ggml-base");
    expect(card.textContent).toContain("Serving");
    expect(card.textContent).toMatch(/atena · ready · 2 in flight/);
    expect(card.textContent).toMatch(/zeus · loading/);
    // Only an admin takes a model off the air.
    expect(screen.queryByRole("button", { name: "Undeploy" })).toBeNull();
  });

  it("draws nothing while no audio model is deployed", async () => {
    const calls = stubApi({ "/api/ui/audio-deployments": { deployments: [] } });
    mount(<AudioDashboardStrip isAdmin />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByTestId("dashboard-audio")).toBeNull();
  });

  it("undeploys for an admin only after the confirmation", async () => {
    const calls = stubApi({ "/api/ui/audio-deployments": { deployments: [deployment] }, "/api/ui/audio-undeploy": {} });
    mount(<AudioDashboardStrip isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Undeploy" }));
    expect(calls.some((c) => c.url.includes("/api/ui/audio-undeploy"))).toBe(false);
    expect(screen.getByText(/atena, zeus/)).toBeTruthy();
    const buttons = screen.getAllByRole("button", { name: "Undeploy" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => {
      const post = calls.find((c) => c.url.includes("/api/ui/audio-undeploy"));
      expect(post?.method).toBe("POST");
      expect(JSON.parse(post!.body!)).toEqual({ deploy_id: "aud-1" });
    });
  });
});

describe("AudioModelTable", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("joins the same file on several machines into one row", () => {
    const file = { path: "/m/ggml-base.bin", name: "ggml-base.bin", size_bytes: 147_000_000, whisper };
    const rows = audioCatalogOf([
      { node_id: "a", hostname: "atena", audio_files: [file], service_status: "ready" },
      { node_id: "b", hostname: "zeus", audio_files: [{ ...file, path: "/other/ggml-base.bin" }], service_status: null },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].machines).toEqual(["atena", "zeus"]);
  });

  it("lists the network's whisper files for an admin", async () => {
    stubApi({
      "/api/ui/audio-machines": {
        machines: [
          {
            node_id: "a",
            hostname: "atena",
            service_status: "ready",
            audio_files: [{ path: "/m/ggml-base.en.bin", name: "ggml-base.en.bin", size_bytes: 1, whisper: { size: "base", multilingual: false } }],
          },
        ],
      },
    });
    mount(<AudioModelTable isAdmin />);
    const table = await screen.findByTestId("audio-models");
    expect(table.textContent).toContain("ggml-base.en.bin");
    expect(table.textContent).toContain("English only");
    expect(table.textContent).toContain("atena");
  });

  it("reads this machine's files for anyone else, and says when there are none", async () => {
    const calls = stubApi({ "/api/ui/audio/files": { audio_files: [], service_status: null } });
    mount(<AudioModelTable isAdmin={false} />);
    expect(await screen.findByText("No audio models")).toBeTruthy();
    expect(calls.every((c) => !c.url.includes("/api/ui/audio-machines"))).toBe(true);
  });
});
