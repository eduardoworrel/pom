/**
 * The POM's own screens as apps on the dock: the menu's entries as this
 * profile sees them (`navForProfile`, the same table the Sidebar and the
 * route guard read), each drawn as an app icon - a tile with its own colour
 * and the menu's glyph. Pieces itself leads the dock (its tile goes to the
 * desktop, never a window), and left out is a plugin's single menu entry, which is that plugin's app and already
 * comes on the dock while it runs. A plugin with several entries (the logs
 * plugin's Logs, Statistics, Quota and Metrics) is one app too: its dock tile
 * opens a window listing them (`usePluginApp`, `SettingsWindow.tsx`). POM's
 * own Logs (the console and the engines' logs) stays a POM screen whether or
 * not a plugin adds a tab to it. My Network and Settings are one app, Settings, like
 * the macOS System Settings: its window lists the pages of both menus on the
 * side (`SettingsWindow.tsx`).
 */
import clsx from "clsx";
import { ListTree, Settings, type LucideIcon } from "lucide-react";
import { useNetworkChatOpen } from "../../lib/networkChatUnread";
import { useProfile } from "../../lib/profile";
import { useNode } from "../../lib/queries";
import { navForProfile, type NavLeaf, type NavSection } from "../nav";

export const PIECES_ROUTE = "/pieces";
const LOGS_ROUTE = "/logs";

export interface SystemApp {
  key: string;
  labelKey: string;
  to: string;
  icon: LucideIcon;
  /** The routes that count as being in this app (a section's children). */
  routes: string[];
  /** Settings only: the menus it gathers, each with its pages, for the window's side list. */
  panes?: SettingsPane[];
}

export interface SettingsPane {
  labelKey: string;
  leaves: NavLeaf[];
}

/** The menu sections the Settings app gathers. */
const SETTINGS_SECTIONS = ["nav.network", "nav.settings"];
export const SETTINGS_APP = "nav.settings";

/** The menu this profile sees, the same the Sidebar draws. */
export function useMenuSections(): NavSection[] {
  const { profile, known } = useProfile();
  const networkChat = useNetworkChatOpen();
  const { data: node } = useNode();
  return known ? navForProfile(profile, true, { networkChat, devMode: node?.pom_dev_mode === true }) : [];
}

/**
 * A plugin as one app: its menu entries (as this profile sees them) as the
 * pages of its window, or `null` when it has fewer than two.
 */
export function usePluginApp(code: string | null): SystemApp | null {
  const sections = useMenuSections();
  if (!code) return null;
  const leaves = sections
    .filter((section) => section.pluginCode === code || section.children?.some((child) => child.pluginCode === code))
    .flatMap((section): NavLeaf[] =>
      section.to ? [{ labelKey: section.labelKey, to: section.to, icon: section.icon, iconImage: section.iconImage }] : (section.children ?? []).filter((child) => child.pluginCode === code),
    );
  if (leaves.length < 2) return null;
  return { key: `plugin:${code}`, labelKey: "", to: leaves[0].to, icon: leaves[0].icon ?? Settings, routes: leaves.map((leaf) => leaf.to), panes: [{ labelKey: "", leaves }] };
}

/** The Settings app as this profile sees it, or `null` when it has no page. */
export function useSettingsApp(): SystemApp | null {
  return systemApps(useMenuSections()).find((app) => app.key === SETTINGS_APP) ?? null;
}

/**
 * The tile colours, by the app's last route segment (or the section's label).
 * Tailwind's `amber`, `rose`, `sky` and `lime` are theme tokens here (one
 * colour, no shades), so the tiles use the other families.
 */
const TINTS: Readonly<Record<string, string>> = {
  // The night sky the puzzle animation plays on, under its white strokes.
  pieces: "from-[#2a1a52] to-[#05030c]",
  "public-networks": "from-blue-400 to-indigo-700",
  dashboard: "from-teal-300 to-cyan-700",
  chat: "from-violet-400 to-fuchsia-700",
  "network-chat": "from-emerald-300 to-teal-700",
  models: "from-orange-300 to-orange-600",
  deploy: "from-red-400 to-red-700",
  logs: "from-slate-400 to-slate-700",
  statistics: "from-green-400 to-green-700",
  quota: "from-yellow-300 to-yellow-600",
  metrics: "from-pink-400 to-pink-700",
  plugins: "from-indigo-400 to-violet-700",
  documentation: "from-orange-400 to-red-600",
  "my-keys": "from-yellow-300 to-orange-600",
  "nav.network": "from-cyan-400 to-blue-700",
  "nav.settings": "from-zinc-400 to-zinc-700",
};

function tintKey(section: NavSection): string {
  if (section.labelKey === "nav.network" || section.labelKey === "nav.settings") return section.labelKey;
  if (section.to === "/") return "dashboard";
  return section.to?.split("/").filter(Boolean).pop() ?? section.labelKey;
}

/** The menu's sections that are apps on the dock, in the menu's order. */
export function systemApps(sections: NavSection[]): SystemApp[] {
  let settings: SystemApp | null = null;
  const apps = sections.flatMap((section): SystemApp[] => {
    if (SETTINGS_SECTIONS.includes(section.labelKey)) {
      const leaves = (section.children ?? []).flatMap((child) => [child, ...(child.children ?? [])]);
      if (leaves.length === 0) return [];
      const pane = { labelKey: section.labelKey, leaves };
      const routes = leaves.map((leaf) => leaf.to);
      // The first of the two takes the place on the dock; the second joins it.
      if (settings) {
        settings.panes!.push(pane);
        settings.routes.push(...routes);
        return [];
      }
      settings = { key: SETTINGS_APP, labelKey: "nav.settings", to: leaves[0].to, icon: Settings, routes, panes: [pane] };
      return [settings];
    }
    // A plugin's entries are its app's; only POM's Logs, which a plugin may
    // take over, stays here as POM's screen.
    if (section.pluginCode) {
      return section.to === LOGS_ROUTE ? [{ key: "logs", labelKey: "nav.logs", to: LOGS_ROUTE, icon: ListTree, routes: [LOGS_ROUTE] }] : [];
    }
    const to = section.to ?? section.children?.[0]?.to;
    if (!to) return [];
    const routes = section.to ? [section.to] : (section.children ?? []).map((child) => child.to);
    return [{ key: tintKey(section), labelKey: section.labelKey, to, icon: section.icon, routes }];
  });
  // Pieces leads the dock, like the Finder.
  return [...apps.filter((app) => app.to === PIECES_ROUTE), ...apps.filter((app) => app.to !== PIECES_ROUTE)];
}

/** Whether the screen at `pathname` belongs to the app. */
export function isInApp(app: SystemApp, pathname: string): boolean {
  return app.routes.some((route) => (route === "/" ? pathname === "/" : pathname === route || pathname.startsWith(`${route}/`)));
}

/** The app icon of a POM screen: a glossy tile in the app's colour with the menu's glyph. */
export function SystemAppIcon({ app }: { app: SystemApp }) {
  const Icon = app.icon;
  return (
    <span
      className={clsx(
        "relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-[0.7rem] bg-gradient-to-br text-white shadow-[0_6px_16px_rgb(0_0_0/0.25)] ring-1 ring-white/15",
        TINTS[app.key] ?? "from-iris/80 to-aqua/70",
      )}
    >
      {/* The light from above that makes the tile read as an icon. */}
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent" />
      <Icon size={20} strokeWidth={2.2} className="relative drop-shadow-[0_1px_1px_rgb(0_0_0/0.35)]" />
    </span>
  );
}
