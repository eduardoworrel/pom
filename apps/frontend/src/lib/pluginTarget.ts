/**
 * Which machine the Plugins screen manages. `null` is this node; a `node_id`
 * is a worker whose operator delegated its management to the admins
 * (`admin/delegated-v1`): this node forwards the plugin calls to it
 * (`crate::remote_management`) and the worker decides whether it takes them.
 *
 * Only the management calls are retargeted - listing, activating, installing,
 * updating, configuring and removing. A plugin's own interface (its screens,
 * assets, events, RPC and lifecycle) always stays on this node.
 */
import { useSyncExternalStore } from "react";

let target: string | null = null;
const listeners = new Set<() => void>();

export function pluginTarget(): string | null {
  return target;
}

export function setPluginTarget(nodeId: string | null) {
  const next = nodeId && nodeId.trim() ? nodeId : null;
  if (next === target) return;
  target = next;
  listeners.forEach((listener) => listener());
}

export function usePluginTarget(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pluginTarget,
    pluginTarget,
  );
}

/** Whether `path` is a plugin management call the target applies to. */
export function isPluginManagementPath(path: string): boolean {
  const bare = path.split("?")[0];
  if (bare === "/api/ui/plugins") return true;
  if (!bare.startsWith("/api/ui/plugins/")) return false;
  const rest = bare.slice("/api/ui/plugins/".length);
  if (rest === "ui" || rest === "events") return false;
  const segments = rest.split("/");
  const interfaceSegments = ["proxy", "assets", "rpc", "open", "close", "lifecycle"];
  return !segments.slice(1).some((segment, index) => index === 0 && interfaceSegments.includes(segment));
}

/** `path` with `node_id` added when the Plugins screen targets another machine. */
export function withPluginTarget(path: string, nodeId: string | null = target): string {
  if (!nodeId || !isPluginManagementPath(path)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}node_id=${encodeURIComponent(nodeId)}`;
}
