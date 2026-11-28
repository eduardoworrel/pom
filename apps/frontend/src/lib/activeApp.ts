/**
 * The dock app opened last as a whole page (desktop mode `full`): Settings or
 * a plugin with several pages, so the page can list that app's pages on its
 * side the way its window does (`components/pieces/SettingsWindow.tsx`). A
 * window reads its own app from its address instead (`windowApp`).
 */
import { useSyncExternalStore } from "react";

let active: string | null = null;
const listeners = new Set<() => void>();

export function setActiveApp(key: string | null) {
  if (active === key) return;
  active = key;
  for (const listener of listeners) listener();
}

export function useActiveApp(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => active,
    () => active,
  );
}
