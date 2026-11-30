// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudMap, dotRadius, latencyColor, type MapNetwork } from "./CloudMap";
import { cloudTotals } from "./CloudTotals";
import { project } from "../lib/worldOutline";

const t = (key: string, values?: Record<string, string | number>) => (values ? `${key}:${JSON.stringify(values)}` : key);

const network = (id: string, extra: Partial<MapNetwork> = {}): MapNetwork => ({
  id, name: id, place: "Somewhere", latitude: 10, longitude: 20, latency: undefined,
  joinable: false, incompatible: false, ...extra,
});

describe("CloudMap", () => {
  afterEach(cleanup);

  it("places a dot per network, coloured by its latency", () => {
    render(<CloudMap networks={[network("fast", { latency: 30 }), network("far", { latency: 420 })]} viewer={null} onSelect={() => undefined} t={t} />);
    expect(screen.getByTestId("cloud-dot-fast").getAttribute("data-latency")).toBe("30");
    expect(screen.getByTestId("cloud-dot-far").getAttribute("data-latency")).toBe("420");
    expect(latencyColor(30)).toContain("lime");
    expect(latencyColor(420)).toContain("rose");
    expect(latencyColor(undefined)).toContain("faint");
  });

  it("pins this machine and links it to the networks it is in", () => {
    render(
      <CloudMap
        networks={[network("work", { role: "worker" }), network("visit", { role: "visitor" }), network("other")]}
        viewer={{ latitude: -23.5, longitude: -46.6, label: "Studio" }}
        onSelect={() => undefined}
        t={t}
      />,
    );
    expect(screen.getByTestId("cloud-you")).toBeTruthy();
    expect(screen.getByTestId("cloud-link-work")).toBeTruthy();
    expect(screen.getByTestId("cloud-link-visit")).toBeTruthy();
    expect(screen.queryByTestId("cloud-link-other")).toBeNull();
  });

  it("offers to set the location when it is not known, and opens a network on click", () => {
    const onSelect = vi.fn();
    const onSetLocation = vi.fn();
    render(<CloudMap networks={[network("a")]} viewer={null} onSelect={onSelect} onSetLocation={onSetLocation} t={t} />);
    fireEvent.click(screen.getByTestId("cloud-set-location"));
    expect(onSetLocation).toHaveBeenCalled();
    fireEvent.mouseEnter(screen.getByTestId("cloud-dot-a"));
    expect(screen.getByTestId("cloud-hover").textContent).toMatch(/Somewhere/);
    fireEvent.click(screen.getByTestId("cloud-dot-a"));
    expect(onSelect).toHaveBeenCalledWith("a");
  });

  it("projects coordinates and sizes dots by machines", () => {
    expect(project(0, 0)).toEqual({ x: 180, y: 90 });
    expect(project(-80, 10).y).toBe(148);
    expect(dotRadius(undefined)).toBeLessThan(dotRadius(25));
    expect(dotRadius(10_000)).toBe(4.2);
  });
});

describe("cloudTotals", () => {
  it("adds what the networks published and finds the nearest measured one", () => {
    const totals = cloudTotals(
      [
        { name: "A", publisherKey: "a", joinable: true, latency: 120 },
        { name: "B", publisherKey: "b", joinable: false, latency: 40 },
        { name: "C", publisherKey: "c", joinable: true, latency: undefined },
      ],
      {
        a: { nodeCount: 3, averageLatencyMs: null, vramTotalMb: 48 * 1024, models: ["qwen", "kimi"] },
        b: { nodeCount: 5, averageLatencyMs: null, vramTotalMb: null, models: ["qwen"] },
      },
    );
    expect(totals).toMatchObject({ networks: 3, publishing: 2, machines: 8, vramMb: 48 * 1024, models: 2, joinable: 2 });
    expect(totals.nearest).toEqual({ name: "B", latency: 40 });
  });
});
