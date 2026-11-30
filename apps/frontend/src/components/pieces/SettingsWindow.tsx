/**
 * The window of an app with several pages - Settings, or a plugin with several
 * menu entries (the logs plugin's Logs, Statistics, Quota and Metrics) - like
 * the macOS System Settings. For Settings: the pages of
 * the My Network and Settings menus (as this profile sees them) listed on
 * the side, grouped by menu, and the page chosen beside them. In a narrow
 * window the list becomes a picker above the page. Drawn only inside a dock
 * window (`App.tsx`, `?pom-window=1`) on one of those pages; the shell with
 * the Sidebar never uses it. The side list is translucent, like macOS
 * sidebars: in a window the desktop shows through it, blurred by the window.
 */
import clsx from "clsx";
import type { ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useI18n } from "../../i18n/provider";
import { isWindowFrame, windowApp } from "../../lib/windowFrame";
import { useActiveApp } from "../../lib/activeApp";
import { isInApp, useMenuSections, usePluginApp, useSettingsApp } from "./systemApps";

/** The screens drawn over the wallpaper with one tint (`App.tsx` uses it in full screen too). */
export const SEE_THROUGH: ReadonlySet<string> = new Set(["/", "/chat", "/deploy", "/plugins", "/public-networks", "/models"]);

export function SettingsWindow({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // A plugin's window (`plugin:<code>`) lists that plugin's pages; any other
  // window on a Settings page lists the Settings ones.
  // Outside a window (full screen mode), the app the dock last opened as a page.
  const activeApp = useActiveApp();
  const sections = useMenuSections();
  // Outside a window the app comes from the address too, so a reload or a
  // link (not only the dock) keeps the side list: the plugin that owns this
  // page, else Settings when the page is one of its.
  const holds = (to?: string) => Boolean(to) && (pathname === to || pathname.startsWith(`${to}/`));
  const routePlugin = sections.flatMap((section) => [section, ...(section.children ?? [])]).find((entry) => entry.pluginCode && holds(entry.to))?.pluginCode ?? null;
  const owner = isWindowFrame() ? windowApp() : routePlugin ? `plugin:${routePlugin}` : activeApp;
  const plugin = usePluginApp(owner?.startsWith("plugin:") ? owner.slice("plugin:".length) : null);
  const settings = useSettingsApp();
  const app = owner?.startsWith("plugin:") && plugin ? plugin : isWindowFrame() || !owner?.startsWith("plugin:") ? settings : null;
  if (!app?.panes || !isInApp(app, pathname)) {
    // A window's page is opaque; only the side list of a paged app lets the
    // desktop through (the window frame is transparent, `index.css`).
    // Documentation draws its own translucent side list and opaque reader.
    if (pathname === "/documentation") return <>{children}</>;
    // The Chat, the Dashboard and Deploy are see-through too, tinted enough to read.
    const tint = SEE_THROUGH.has(pathname) ? "bg-ink/80" : "bg-ink";
    return isWindowFrame() ? <div className={clsx("flex h-full min-h-0 flex-col", tint)}>{children}</div> : <>{children}</>;
  }
  const leaves = app.panes.flatMap((pane) => pane.leaves);
  // The deepest page that holds the address (Participants, not Network info).
  const current = leaves
    .filter((leaf) => pathname === leaf.to || pathname.startsWith(`${leaf.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0];
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col sm:flex-row">
      <nav aria-label={app.labelKey ? t(app.labelKey) : undefined} className="hidden w-56 shrink-0 overflow-y-auto border-r border-white/10 bg-surface/65 px-2 pb-3 pt-11 sm:block">
        {app.panes.map((pane) => (
          <div key={pane.labelKey || "pages"} className="mb-4">
            {pane.labelKey && <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{t(pane.labelKey)}</p>}
            {pane.leaves.map((leaf) => {
              const Icon = leaf.icon;
              return (
                <NavLink
                  key={leaf.to}
                  to={leaf.to}
                  className={clsx(
                    "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                    leaf === current ? "bg-iris/25 text-white" : "text-muted hover:bg-white/5 hover:text-white",
                  )}
                >
                  {leaf.iconImage ? (
                    <img src={leaf.iconImage} alt="" className="h-5 w-5 rounded" />
                  ) : (
                    Icon && (
                      <span className="flex h-5 w-5 items-center justify-center rounded bg-white/10">
                        <Icon size={13} />
                      </span>
                    )
                  )}
                  <span className="truncate">{t(leaf.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-b border-line bg-surface p-2 sm:hidden">
        <select
          aria-label={t("nav.settings")}
          value={current?.to ?? ""}
          onChange={(event) => navigate(event.target.value)}
          className="w-full rounded-md border border-line bg-ink px-2 py-1.5 text-sm text-white"
        >
          {app.panes.map((pane) => (
            <optgroup key={pane.labelKey || "pages"} label={pane.labelKey ? t(pane.labelKey) : ""}>
              {pane.leaves.map((leaf) => (
                <option key={leaf.to} value={leaf.to}>
                  {t(leaf.labelKey)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-ink">{children}</div>
    </div>
  );
}
