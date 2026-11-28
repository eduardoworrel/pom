// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Link, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { LocaleProvider } from "../../i18n/provider";
import { WindowLayer, WindowsProvider, useWindows, MIN_WIDTH, DOCK_SPACE, tile, type AppWindow } from "./windows";

beforeAll(() => {
  // jsdom has no PointerEvent: a MouseEvent carries the coordinates.
  if (!("PointerEvent" in window)) {
    class PointerEventShim extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    }
    (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = PointerEventShim;
  }
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** What a window draws: its own address, and a link that moves it. */
function Screen() {
  const { pathname } = useLocation();
  return (
    <div>
      <p data-testid="where">{pathname}</p>
      <Link to="/other">go</Link>
    </div>
  );
}

function Opener() {
  const windows = useWindows()!;
  return (
    <>
      <p data-testid="mode">{windows.mode}</p>
      <button onClick={() => windows.setMode("full")}>full mode</button>
      <button onClick={() => windows.open({ key: "a", title: "Models", path: "/models", icon: null })}>open a</button>
      <button onClick={() => windows.open({ key: "b", title: "Chat", path: "/chat", icon: null })}>open b</button>
    </>
  );
}

function mount() {
  return render(
    <LocaleProvider initialLocale="en">
      <MemoryRouter initialEntries={["/pieces"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <WindowsProvider>
          <Routes>
            <Route path="*" element={<Screen />} />
          </Routes>
          <Opener />
          <WindowLayer />
        </WindowsProvider>
      </MemoryRouter>
    </LocaleProvider>,
  );
}

const z = (key: string) => Number(screen.getByTestId(`window-${key}`).style.zIndex);

describe("windows", () => {
  it("opens several windows at once, each on its own address, and one per app", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    fireEvent.click(screen.getByText("open b"));
    fireEvent.click(screen.getByText("open a"));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    expect(screen.getByTestId("window-frame-a").getAttribute("src")).toBe("/admin-ui/models?pom-window=1&pom-app=a");
    expect(screen.getByTestId("window-frame-b").getAttribute("src")).toBe("/admin-ui/chat?pom-window=1&pom-app=b");
    // Opening an open app again brings it to the front.
    expect(z("a")).toBeGreaterThan(z("b"));
  });

  it("draws the screen in an iframe the window's size, so its layout follows the window", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    const frame = screen.getByTestId("window-frame-a") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/admin-ui/models?pom-window=1&pom-app=a");
    expect(frame.className).toContain("h-full w-full");
  });

  it("comes to the front when clicked", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    fireEvent.click(screen.getByText("open b"));
    fireEvent.pointerDown(screen.getByTestId("window-a"));
    expect(z("a")).toBeGreaterThan(z("b"));
  });

  it("moves by its title bar and resizes by its corner, never below the minimum", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    const win = screen.getByTestId("window-a");
    const left = parseFloat(win.style.left);
    const bar = screen.getByTestId("window-titlebar-a");
    fireEvent.pointerDown(bar, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(bar, { clientX: 250, clientY: 160, pointerId: 1 });
    fireEvent.pointerUp(bar, { pointerId: 1 });
    expect(parseFloat(win.style.left)).toBe(left + 150);
    const corner = screen.getByTestId("window-resize-a");
    fireEvent.pointerDown(corner, { button: 0, clientX: 500, clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(corner, { clientX: -2000, clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(corner, { pointerId: 1 });
    expect(parseFloat(win.style.width)).toBe(MIN_WIDTH);
  });

  it("resizes by any edge or corner, the west and north ones moving its origin", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    const win = screen.getByTestId("window-a");
    const [left, top, width, height] = ["left", "top", "width", "height"].map((k) => parseFloat(win.style.getPropertyValue(k)));
    const west = screen.getByTestId("window-resize-w-a");
    fireEvent.pointerDown(west, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(west, { clientX: 60, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(west, { pointerId: 1 });
    expect(parseFloat(win.style.left)).toBe(left - 40);
    expect(parseFloat(win.style.width)).toBe(width + 40);
    const south = screen.getByTestId("window-resize-s-a");
    fireEvent.pointerDown(south, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(south, { clientX: 100, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(south, { pointerId: 1 });
    expect(parseFloat(win.style.height)).toBe(height + 50);
    expect(parseFloat(win.style.top)).toBe(top);
  });

  it("hides the title bar until the pointer nears the top edge, keeping the lights", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    const bar = screen.getByTestId("window-titlebar-a");
    expect(bar.className).toContain("opacity-0");
    expect(screen.getByRole("button", { name: "Close Models" })).toBeTruthy();
    fireEvent.pointerEnter(screen.getByTestId("window-reveal-a"));
    expect(bar.dataset.revealed).toBe("true");
    expect(screen.getByTestId("window-lights-a").className).toContain("opacity-100");
    fireEvent.pointerLeave(bar);
    expect(bar.dataset.revealed).toBeUndefined();
    // The lights fade with the bar.
    expect(screen.getByTestId("window-lights-a").className).toContain("opacity-35");
  });

  it("switches from tiled to custom once a window is moved, and hides windows in full mode", () => {
    mount();
    expect(screen.getByTestId("mode").textContent).toBe("tiled");
    fireEvent.click(screen.getByText("open a"));
    const bar = screen.getByTestId("window-titlebar-a");
    fireEvent.pointerDown(bar, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(bar, { clientX: 130, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(bar, { pointerId: 1 });
    expect(screen.getByTestId("mode").textContent).toBe("custom");
    fireEvent.click(screen.getByText("full mode"));
    expect(screen.queryByTestId("window-a")).toBeNull();
  });

  it("minimizes, zooms and closes with the traffic lights", () => {
    mount();
    fireEvent.click(screen.getByText("open a"));
    fireEvent.click(screen.getByRole("button", { name: "Zoom Models" }));
    expect(screen.getByTestId("window-a").className).toContain("inset-2");
    fireEvent.click(screen.getByRole("button", { name: "Restore Models" }));
    fireEvent.click(screen.getByRole("button", { name: "Minimize Models" }));
    expect(screen.getByTestId("window-a").classList.contains("hidden")).toBe(true);
    // The dock brings a minimized window back, its screen still mounted.
    fireEvent.click(screen.getByText("open a"));
    expect(screen.getByTestId("window-a").classList.contains("hidden")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close Models" }));
    expect(screen.queryByTestId("window-a")).toBeNull();
  });

  it("tiles one window full, two half and half, three as two on top and one below", () => {
    const w = (key: string, minimized = false): AppWindow => ({ key, title: key, path: "/", icon: null, x: 0, y: 0, width: 1, height: 1, z: 1, minimized, maximized: true });
    const area = { width: 1008, height: 808 + DOCK_SPACE };
    const frame = (all: AppWindow[]) => all.map(({ x, y, width, height }) => [x, y, width, height]);
    expect(frame(tile([w("a")], area))).toEqual([[8, 8, 992, 792]]);
    expect(frame(tile([w("a"), w("b")], area))).toEqual([[8, 8, 492, 792], [508, 8, 492, 792]]);
    expect(frame(tile([w("a"), w("b"), w("c")], area))).toEqual([[8, 8, 492, 392], [508, 8, 492, 392], [8, 408, 992, 392]]);
    // A minimized window takes no place, and a tiled window is no longer zoomed.
    const two = tile([w("a"), w("b", true)], area);
    expect(frame(two)[0]).toEqual([8, 8, 992, 792]);
    expect(two[0].maximized).toBe(false);
  });

  it("comes back after a reload where it was", () => {
    const first = mount();
    fireEvent.click(screen.getByText("open a"));
    first.unmount();
    mount();
    expect(screen.getByTestId("window-frame-a").getAttribute("src")).toBe("/admin-ui/models?pom-window=1&pom-app=a");
  });
});
