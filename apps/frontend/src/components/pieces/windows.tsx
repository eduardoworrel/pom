/**
 * The POM's windows: a click on the dock opens the app in a window like a
 * macOS one, over the screen, instead of leaving the screen. A window has a
 * title bar to drag it by, the three traffic lights (close, minimize back to
 * the dock, zoom to the whole content column), a corner to resize it, and
 * comes to the front when clicked. Several can be open at once, one per app.
 * Opening, closing, minimizing or bringing back a window tiles the visible
 * ones in the layer: one fills it, two share it half and half, and from three
 * on they go two per row with an odd last one taking the whole bottom row.
 * A window dragged or resized afterwards keeps its place until the next tiling.
 * The open windows are kept in this browser (`localStorage`, best effort), so
 * a reload brings them back where they were; their icons, which cannot be
 * stored, come back from the dock (`setIcon`).
 *
 * What a window draws is the screen of a route, in an iframe of this same
 * panel opened with `?pom-window=1` (`lib/windowFrame.ts`), where `App.tsx`
 * draws the screen alone. The iframe is the window's size, so the screen's
 * breakpoints and `matchMedia` follow the window and not the browser, and a
 * link inside a window moves only that window. A minimized window stays
 * mounted, so its screen keeps its state until it is closed.
 */
import clsx from "clsx";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useI18n } from "../../i18n/provider";
import { windowFrameUrl } from "../../lib/windowFrame";
import { storageKey } from "../../lib/brand";

const STORE = storageKey("windows");

/** The windows saved by the last visit, without their icons; none when storage fails. */
function loadWindows(): AppWindow[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((w) => w && typeof w.key === "string" && typeof w.path === "string")
      .map((w) => ({ ...w, icon: null }) as AppWindow);
  } catch {
    return [];
  }
}

function saveWindows(all: AppWindow[]) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    localStorage.setItem(STORE, JSON.stringify(all.map(({ icon, ...rest }) => rest)));
  } catch {
    // A private window or blocked storage: the windows just do not survive a reload.
  }
}

export interface AppWindow {
  /** One window per app: opening the same app again brings this one back. */
  key: string;
  title: string;
  path: string;
  icon: ReactNode;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
}

export interface OpenWindow {
  key: string;
  title: string;
  path: string;
  icon: ReactNode;
}

/**
 * How the dock opens an app. `full`: the app's screen, the whole page, no
 * window (as navigating to its route). `tiled`: windows that share the screen,
 * tiled again on every open and close. `custom`: windows left where the
 * operator puts them; moving or resizing one in `tiled` switches to it.
 */
export type DesktopMode = "full" | "tiled" | "custom";
const MODE_STORE = storageKey("desktop-mode");

function loadMode(): DesktopMode {
  try {
    const saved = localStorage.getItem(MODE_STORE);
    return saved === "full" || saved === "custom" ? saved : "tiled";
  } catch {
    return "tiled";
  }
}

interface WindowsValue {
  windows: AppWindow[];
  mode: DesktopMode;
  setMode: (mode: DesktopMode) => void;
  /** Opens the app's window, or brings it back and to the front. */
  open: (window: OpenWindow) => void;
  close: (key: string) => void;
  focus: (key: string) => void;
  minimize: (key: string) => void;
  toggleMaximized: (key: string) => void;
  move: (key: string, frame: Partial<Pick<AppWindow, "x" | "y" | "width" | "height">>) => void;
  /** Gives a window restored without its icon the icon the dock draws for it. */
  setIcon: (key: string, icon: ReactNode) => void;
  /** The layer's size, which the tiling fills; the layer reports it. */
  setArea: (area: Area) => void;
}

const WindowsContext = createContext<WindowsValue | null>(null);

export const MIN_WIDTH = 360;
export const MIN_HEIGHT = 240;
const DEFAULT_WIDTH = 980;
const DEFAULT_HEIGHT = 640;
/** Each new window lands this far below and to the right of the last one, while the layer has no size. */
const CASCADE = 28;
/** The space around and between tiled windows. */
const GAP = 8;
/** The dock's band at the bottom of the layer: no window is placed over it. */
export const DOCK_SPACE = 84;

type Area = { width: number; height: number };

/** The visible windows tiled in the area: two per row, an odd last one alone on its row. */
export function tile(all: AppWindow[], area: Area): AppWindow[] {
  if (area.width <= 0 || area.height <= 0) return all;
  const shown = all.filter((w) => !w.minimized);
  if (shown.length === 0) return all;
  const rows = Math.ceil(shown.length / 2);
  const height = (area.height - DOCK_SPACE - GAP * (rows + 1)) / rows;
  const frames = new Map<string, Pick<AppWindow, "x" | "y" | "width" | "height">>();
  shown.forEach((w, i) => {
    const row = Math.floor(i / 2);
    const alone = row === rows - 1 && shown.length % 2 === 1;
    const width = alone ? area.width - GAP * 2 : (area.width - GAP * 3) / 2;
    frames.set(w.key, {
      x: GAP + (alone ? 0 : (i % 2) * (width + GAP)),
      y: GAP + row * (height + GAP),
      width: Math.max(MIN_WIDTH, Math.floor(width)),
      height: Math.max(MIN_HEIGHT, Math.floor(height)),
    });
  });
  return all.map((w) => (frames.has(w.key) ? { ...w, ...frames.get(w.key)!, maximized: false } : w));
}

export function WindowsProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<AppWindow[]>(loadWindows);
  const top = useRef(Math.max(1, ...windows.map((w) => w.z)));
  const area = useRef<Area>({ width: 0, height: 0 });
  // Restored windows keep their saved frames when the layer first reports its size.
  const restored = useRef(windows.length > 0);
  useEffect(() => saveWindows(windows), [windows]);
  const [mode, setModeState] = useState<DesktopMode>(loadMode);
  const modeRef = useRef(mode);
  // Only the tiled mode arranges the windows by itself.
  const retile = (all: AppWindow[]) => (modeRef.current === "tiled" ? tile(all, area.current) : all);
  const setMode = useCallback((next: DesktopMode) => {
    modeRef.current = next;
    setModeState(next);
    try {
      localStorage.setItem(MODE_STORE, next);
    } catch {
      // Blocked storage: the mode lasts until the page reloads.
    }
    if (next === "tiled") setWindows((all) => tile(all, area.current));
  }, []);

  const focus = useCallback((key: string) => {
    setWindows((all) => {
      const current = all.find((w) => w.key === key);
      if (!current || (current.z === top.current && !current.minimized)) return all;
      top.current += 1;
      const next = all.map((w) => (w.key === key ? { ...w, z: top.current, minimized: false } : w));
      // A window back from the dock takes its place in the tiling again.
      return current.minimized ? retile(next) : next;
    });
  }, []);

  const open = useCallback((next: OpenWindow) => {
    setWindows((all) => {
      top.current += 1;
      const existing = all.find((w) => w.key === next.key);
      if (existing) {
        const raised = all.map((w) => (w.key === next.key ? { ...w, z: top.current, minimized: false } : w));
        return existing.minimized ? retile(raised) : raised;
      }
      const step = all.length % 8;
      return retile([
        ...all,
        {
          ...next,
          x: 32 + step * CASCADE,
          y: 24 + step * CASCADE,
          width: area.current.width > 0 ? Math.max(MIN_WIDTH, Math.min(DEFAULT_WIDTH, area.current.width - 32 - step * CASCADE - GAP)) : DEFAULT_WIDTH,
          // A new window stops above the dock.
          height: area.current.height > 0 ? Math.max(MIN_HEIGHT, Math.min(DEFAULT_HEIGHT, area.current.height - DOCK_SPACE - 24 - step * CASCADE)) : DEFAULT_HEIGHT,
          z: top.current,
          minimized: false,
          maximized: false,
        },
      ]);
    });
  }, []);

  const value = useMemo<WindowsValue>(
    () => ({
      windows,
      mode,
      setMode,
      open,
      focus,
      close: (key) => setWindows((all) => retile(all.filter((w) => w.key !== key))),
      minimize: (key) => setWindows((all) => retile(all.map((w) => (w.key === key ? { ...w, minimized: true } : w)))),
      toggleMaximized: (key) => setWindows((all) => all.map((w) => (w.key === key ? { ...w, maximized: !w.maximized } : w))),
      setIcon: (key, icon) => setWindows((all) => (all.some((w) => w.key === key && w.icon == null) ? all.map((w) => (w.key === key ? { ...w, icon } : w)) : all)),
      move: (key, frame) => setWindows((all) => all.map((w) => (w.key === key ? { ...w, ...frame } : w))),
      setArea: (next) => {
        if (next.width === area.current.width && next.height === area.current.height) return;
        const first = area.current.width === 0;
        area.current = next;
        if (first && restored.current) return;
        setWindows((all) => retile(all));
      },
    }),
    [windows, mode, setMode, open, focus],
  );
  return <WindowsContext.Provider value={value}>{children}</WindowsContext.Provider>;
}

/** The windows, or `null` outside a `WindowsProvider` (the dock then navigates). */
export function useWindows(): WindowsValue | null {
  return useContext(WindowsContext);
}

/** Every open window, over the screen and below the top bar. */
export function WindowLayer() {
  const windows = useWindows();
  const layer = useRef<HTMLDivElement>(null);
  const setArea = windows?.setArea;
  // The layer is always there, empty or not, so the tiling knows its size.
  useEffect(() => {
    const element = layer.current;
    if (!element || !setArea || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setArea({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [setArea]);
  if (!windows) return null;
  return (
    <div ref={layer} data-testid="window-layer" className="pointer-events-none absolute inset-x-0 bottom-0 top-8 z-30 overflow-hidden">
      {/* In the full mode the screens open as pages: the windows wait, unshown. */}
      {windows.mode !== "full" && windows.windows.map((w) => <Window key={w.key} window={w} />)}
    </div>
  );
}

/** Which edges a resize moves: n/s/e/w and the four corners. */
type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Gesture = { kind: "move" | Edge; moved?: boolean; pointerX: number; pointerY: number; frame: Pick<AppWindow, "x" | "y" | "width" | "height"> };

function Window({ window: w }: { window: AppWindow }) {
  const { t } = useI18n();
  const windows = useWindows()!;
  const gesture = useRef<Gesture | null>(null);
  const [revealed, setRevealed] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const lights = useRef<HTMLDivElement>(null);
  // The bar and the lights hide together once the pointer leaves both (not
  // when it passes from one to the other) and no drag holds them.
  const hideBar = (event: ReactPointerEvent) => {
    const to = event.relatedTarget;
    if (gesture.current) return;
    if (to instanceof Node && (bar.current?.contains(to) || lights.current?.contains(to))) return;
    setRevealed(false);
  };
  const element = useRef<HTMLElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // While a window moves or resizes, no iframe (of any window) takes the
  // pointer from it: the layer carries `data-dragging` and every iframe yields.
  const setDragging = (on: boolean) => {
    const layer = element.current?.parentElement;
    if (!layer) return;
    if (on) layer.dataset.dragging = "1";
    else delete layer.dataset.dragging;
  };
  const { focus } = windows;
  // A click inside the iframe never reaches this page; the page only loses
  // focus to it. That is the click that brings the window to the front.
  useEffect(() => {
    const onBlur = () =>
      window.setTimeout(() => {
        if (document.activeElement === frame.current) focus(w.key);
      });
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [focus, w.key]);
  // Minimizing shrinks the window into its app's dock icon, like the macOS
  // genie; coming back from the dock grows it out of the icon again.
  const toDock = (reverse: boolean) => {
    const section = element.current;
    const icon = document.querySelector(`[data-dock-key="${w.key.replace(/["\\]/g, "\\$&")}"]`)?.getBoundingClientRect();
    if (!section || !icon || typeof section.animate !== "function") return null;
    const rect = section.getBoundingClientRect();
    const dx = icon.left + icon.width / 2 - (rect.left + rect.width / 2);
    const dy = icon.top + icon.height / 2 - (rect.top + rect.height / 2);
    const scale = Math.max(icon.width / Math.max(rect.width, 1), 0.04);
    const frames = [
      { transform: "none", opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2 },
    ];
    // `forwards` holds the shrunk frame until React hides the window; without
    // it the window flashes back at full size for a frame first.
    return section.animate(reverse ? frames.reverse() : frames, { duration: 380, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: reverse ? "none" : "forwards" });
  };
  const minimize = () => {
    const animation = toDock(false);
    if (!animation) return windows.minimize(w.key);
    shrink.current = animation;
    animation.onfinish = () => windows.minimize(w.key);
  };
  const shrink = useRef<Animation | null>(null);
  const wasMinimized = useRef(w.minimized);
  // Before paint: the held shrink is dropped once hidden, and a window back
  // from the dock starts small, never drawn at full size first.
  useLayoutEffect(() => {
    if (w.minimized) {
      shrink.current?.cancel();
      shrink.current = null;
    }
    if (wasMinimized.current && !w.minimized) toDock(true);
    wasMinimized.current = w.minimized;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.minimized]);
  const focused = windows.windows.every((other) => other.minimized || other.z <= w.z);

  const begin = (kind: Gesture["kind"]) => (event: ReactPointerEvent) => {
    if (event.button !== 0 || w.maximized) return;
    // A press on a traffic light is that button's.
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    windows.focus(w.key);
    setDragging(true);
    gesture.current = { kind, pointerX: event.clientX, pointerY: event.clientY, frame: { x: w.x, y: w.y, width: w.width, height: w.height } };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

  const drag = (event: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.pointerX;
    const dy = event.clientY - g.pointerY;
    if (dx !== 0 || dy !== 0) g.moved = true;
    const rect = element.current?.parentElement?.getBoundingClientRect();
    // A layer not laid out yet (no size) does not bound the window.
    const parent = rect && rect.width > 0 && rect.height > 0 ? rect : null;
    if (g.kind === "move") {
      // The title bar never leaves the layer: there is always something to grab.
      const maxX = parent ? parent.width - 80 : Infinity;
      const maxY = parent ? parent.height - 36 : Infinity;
      windows.move(w.key, {
        x: Math.min(Math.max(g.frame.x + dx, 80 - g.frame.width), maxX),
        y: Math.min(Math.max(g.frame.y + dy, 0), maxY),
      });
    } else {
      // A west or north edge moves the window's origin with it; the opposite
      // edge stays put, and no side shrinks past the minimum.
      const frame = { ...g.frame };
      if (g.kind.includes("e")) frame.width = Math.max(MIN_WIDTH, g.frame.width + dx);
      if (g.kind.includes("s")) frame.height = Math.max(MIN_HEIGHT, g.frame.height + dy);
      if (g.kind.includes("w")) {
        frame.width = Math.max(MIN_WIDTH, g.frame.width - dx);
        frame.x = g.frame.x + g.frame.width - frame.width;
      }
      if (g.kind.includes("n")) {
        frame.height = Math.max(MIN_HEIGHT, g.frame.height - dy);
        frame.y = Math.max(0, g.frame.y + g.frame.height - frame.height);
        frame.height = g.frame.y + g.frame.height - frame.y;
      }
      windows.move(w.key, frame);
    }
  };

  const end = (event: ReactPointerEvent) => {
    // A window the operator moved or resized leaves the tiling: custom mode.
    if (gesture.current?.moved && windows.mode === "tiled") windows.setMode("custom");
    gesture.current = null;
    setDragging(false);
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  };

  return (
    <section
      ref={element}
      role="dialog"
      aria-label={w.title}
      data-testid={`window-${w.key}`}
      onPointerDownCapture={() => windows.focus(w.key)}
      style={w.maximized ? { zIndex: w.z } : { left: w.x, top: w.y, width: w.width, height: w.height, zIndex: w.z }}
      className={clsx(
        "pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border bg-ink/15 shadow-[0_24px_70px_rgb(0_0_0/0.55)] backdrop-blur-2xl backdrop-brightness-125 backdrop-saturate-150",
        // Zoomed, it fills the layer down to the dock's band.
        w.maximized ? "inset-2 bottom-[84px]" : "",
        focused ? "border-white/20" : "border-white/10",
        w.minimized && "hidden",
      )}
    >
      {/* The screen takes the whole window: the title bar is hidden until the
          pointer nears the top edge, then it slides in, translucent, over the
          screen. The traffic lights stay visible at the top left; the screen
          inside leaves them room (`WindowLeadInset` in the frame). */}
      {/* Transparent: the frame draws its pages opaque and a paged app's side
          list translucent, over this window's blur of the desktop. */}
      <div className="relative min-h-0 flex-1">
        <iframe
          ref={frame}
          title={w.title}
          src={windowFrameUrl(w.path, w.key)}
          data-testid={`window-frame-${w.key}`}
          className="absolute inset-0 h-full w-full border-0 [[data-dragging]_&]:pointer-events-none"
        />
      </div>
      <div
        aria-hidden="true"
        data-testid={`window-reveal-${w.key}`}
        onPointerEnter={() => setRevealed(true)}
        onPointerDown={begin("move")}
        onPointerMove={drag}
        onPointerUp={end}
        onPointerCancel={end}
        className="absolute inset-x-0 top-1.5 z-20 h-3"
      />
      <header
        ref={bar}
        data-testid={`window-titlebar-${w.key}`}
        data-revealed={revealed ? "true" : undefined}
        onPointerDown={begin("move")}
        onPointerMove={drag}
        onPointerUp={end}
        onPointerCancel={end}
        onPointerLeave={hideBar}
        onDoubleClick={(event) => {
          if (!(event.target as HTMLElement).closest("button")) windows.toggleMaximized(w.key);
        }}
        className={clsx(
          "absolute inset-x-0 top-0 z-20 flex h-9 select-none items-center border-b border-white/10 px-3 backdrop-blur-xl backdrop-saturate-150 transition-opacity duration-200",
          focused ? "bg-raised/60" : "bg-surface/60",
          revealed ? "opacity-100" : "pointer-events-none opacity-0",
          !w.maximized && "cursor-grab active:cursor-grabbing",
        )}
      >
        <div className="pointer-events-none absolute inset-x-24 flex items-center justify-center gap-2 truncate text-xs font-medium text-fg/80">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded [&_*]:!h-4 [&_*]:!w-4">{w.icon}</span>
          <span className="truncate">{w.title}</span>
        </div>
      </header>
      <div
        ref={lights}
        data-testid={`window-lights-${w.key}`}
        onPointerEnter={() => setRevealed(true)}
        onPointerLeave={hideBar}
        className={clsx(
          "group/lights absolute left-3 top-0 z-30 flex h-9 items-center gap-2 transition-opacity duration-200",
          // Faint over the screen until the pointer comes their way, like the bar.
          revealed ? "opacity-100" : "opacity-35",
        )}
      >
        <TrafficLight tone="close" label={t("windows.close", { name: w.title })} onClick={() => windows.close(w.key)} dim={!focused} />
        <TrafficLight tone="minimize" label={t("windows.minimize", { name: w.title })} onClick={minimize} dim={!focused} />
        <TrafficLight
          tone="zoom"
          label={t(w.maximized ? "windows.restore" : "windows.zoom", { name: w.title })}
          onClick={() => windows.toggleMaximized(w.key)}
          dim={!focused}
        />
      </div>
      {/* Every edge and corner resizes, like a desktop window: thin strips
          along the sides and larger squares at the corners, over the content. */}
      {!w.maximized &&
        RESIZE_HANDLES.map(({ edge, className }) => (
          <div
            key={edge}
            aria-hidden="true"
            data-testid={edge === "se" ? `window-resize-${w.key}` : `window-resize-${edge}-${w.key}`}
            onPointerDown={begin(edge)}
            onPointerMove={drag}
            onPointerUp={end}
            onPointerCancel={end}
            className={clsx("absolute", edge.includes("n") ? "z-40" : "z-10", className)}
          />
        ))}
    </section>
  );
}

const RESIZE_HANDLES: { edge: Edge; className: string }[] = [
  { edge: "n", className: "inset-x-3 top-0 h-1.5 cursor-ns-resize" },
  { edge: "s", className: "inset-x-3 bottom-0 h-1.5 cursor-ns-resize" },
  { edge: "e", className: "inset-y-3 right-0 w-1.5 cursor-ew-resize" },
  { edge: "w", className: "inset-y-3 left-0 w-1.5 cursor-ew-resize" },
  { edge: "nw", className: "left-0 top-0 h-3 w-3 cursor-nwse-resize" },
  { edge: "ne", className: "right-0 top-0 h-3 w-3 cursor-nesw-resize" },
  { edge: "sw", className: "bottom-0 left-0 h-3 w-3 cursor-nesw-resize" },
  { edge: "se", className: "bottom-0 right-0 h-4 w-4 cursor-nwse-resize" },
];

const LIGHTS = {
  close: { color: "bg-[#ff5f57]", hover: "group-hover/lights:bg-[#ff5f57]", glyph: "×" },
  minimize: { color: "bg-[#febc2e]", hover: "group-hover/lights:bg-[#febc2e]", glyph: "−" },
  zoom: { color: "bg-[#28c840]", hover: "group-hover/lights:bg-[#28c840]", glyph: "+" },
} as const;

function TrafficLight({ tone, label, onClick, dim }: { tone: keyof typeof LIGHTS; label: string; onClick: () => void; dim: boolean }) {
  const light = LIGHTS[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={clsx(
        "flex h-3 w-3 items-center justify-center rounded-full text-[9px] font-bold leading-none text-black/60 ring-1 ring-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aqua/70",
        // An unfocused window's lights are grey until the pointer reaches them, like macOS.
        dim ? `bg-white/20 ${light.hover}` : light.color,
      )}
    >
      <span className="opacity-0 group-hover/lights:opacity-100">{light.glyph}</span>
    </button>
  );
}
