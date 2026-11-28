/**
 * Plugin calls aimed at another machine. The node forwards a plugin
 * management call that carries `?node_id=` to that machine
 * (`crate::remote_management`), and the machine decides whether it takes it:
 * a worker that delegated its management takes an admin's call.
 *
 * Only the management calls carry the target - listing, activating,
 * installing, updating, configuring and removing. A plugin's own interface
 * (its screens, assets, events, RPC and lifecycle) always stays local.
 */

/** Whether `path` is a plugin management call a target applies to. */
export function isPluginManagementPath(path: string): boolean {
  const bare = path.split("?")[0];
  if (bare === "/api/ui/plugins") return true;
  if (!bare.startsWith("/api/ui/plugins/")) return false;
  const rest = bare.slice("/api/ui/plugins/".length);
  if (rest === "ui" || rest === "events") return false;
  const interfaceSegments = ["proxy", "assets", "rpc", "open", "close", "lifecycle"];
  return !interfaceSegments.includes(rest.split("/")[1] ?? "");
}

/** `path` with `node_id` added when `nodeId` names another machine. */
export function withPluginTarget(path: string, nodeId: string | null): string {
  if (!nodeId || !isPluginManagementPath(path)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}node_id=${encodeURIComponent(nodeId)}`;
}
