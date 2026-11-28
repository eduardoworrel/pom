/**
 * What the operator made of the dock, kept in this browser like the icons'
 * order: the POM screens taken off it (`hidden`, brought back on Settings >
 * Appearance) and the apps kept on it while closed (`kept`, dragged there from
 * the Pieces desktop or "Keep in Dock"). The dock, Pieces and Appearance read
 * the same state; a change in one reaches the others through an event (and the
 * panel's other pages through `storage`).
 */
import { useCallback, useEffect, useState } from "react";
import { storageKey } from "./brand";

export const DOCK_ORDER_KEY = storageKey("dock.order");
const HIDDEN_KEY = storageKey("dock.hidden");
const KEPT_KEY = storageKey("dock.kept");
const CHANGED = "pom-dock-changed";

function readList(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Blocked storage: the change lasts until the page reloads.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const readDockOrder = () => readList(DOCK_ORDER_KEY);
export const writeDockOrder = (order: string[]) => writeList(DOCK_ORDER_KEY, order);

/** Keeps `codes` on the dock, placed before the icon `beforeKey` (or at the end). */
export function keepInDock(codes: string[], beforeKey: string | null) {
  writeList(KEPT_KEY, [...new Set([...readList(KEPT_KEY), ...codes])]);
  const keys = codes.map((code) => `plugin:${code}`);
  const order = readDockOrder().filter((key) => !keys.includes(key));
  const at = beforeKey ? order.indexOf(beforeKey) : -1;
  writeDockOrder(at < 0 ? [...order, ...keys] : [...order.slice(0, at), ...keys, ...order.slice(at)]);
}

/** Pieces opens the launcher, the way back to everything else: it never leaves the dock. */
export const FIXED_ON_DOCK = "system:pieces";

export function removeFromDock(key: string) {
  if (key === FIXED_ON_DOCK) return;
  if (key.startsWith("plugin:")) writeList(KEPT_KEY, readList(KEPT_KEY).filter((code) => `plugin:${code}` !== key));
  else writeList(HIDDEN_KEY, [...new Set([...readList(HIDDEN_KEY), key])]);
}

export function showInDock(key: string) {
  writeList(HIDDEN_KEY, readList(HIDDEN_KEY).filter((hidden) => hidden !== key));
}

/** The dock's state, read again on every change. */
export function useDockPrefs(): { hidden: ReadonlySet<string>; kept: ReadonlySet<string>; order: string[]; setOrder: (order: string[]) => void } {
  const read = useCallback(() => ({ hidden: new Set(readList(HIDDEN_KEY).filter((key) => key !== FIXED_ON_DOCK)), kept: new Set(readList(KEPT_KEY)), order: readDockOrder() }), []);
  const [state, setState] = useState(read);
  useEffect(() => {
    const reload = () => setState(read());
    const onStorage = (event: StorageEvent) => [HIDDEN_KEY, KEPT_KEY, DOCK_ORDER_KEY].includes(event.key ?? "") && reload();
    window.addEventListener(CHANGED, reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGED, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, [read]);
  // A live reorder while dragging stays in memory; it is written on drop.
  const setOrder = useCallback((order: string[]) => setState((current) => ({ ...current, order })), []);
  return { ...state, setOrder };
}
