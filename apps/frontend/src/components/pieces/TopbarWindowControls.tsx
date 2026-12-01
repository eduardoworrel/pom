/**
 * In full screen mode chosen from a window's green piece, the screen's window
 * controls sit in the top bar beside the PoM menu: red closes it and goes to
 * the desktop, yellow puts it on the dock as a minimized window, green goes
 * back to the windowed mode it came from with the screen in its window again.
 * Not on a phone (full screen whatever was chosen) nor on Pieces itself.
 */
import { useLocation, useNavigate } from "react-router-dom";
import { useI18n } from "../../i18n/provider";
import { setActiveApp, useActiveApp } from "../../lib/activeApp";
import { PIECES_ROUTE, SystemAppIcon, isInApp, systemApps, useMenuSections } from "./systemApps";
import { PieceControls, useWindows } from "./windows";

export function TopbarWindowControls() {
  const windows = useWindows();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const activeApp = useActiveApp();
  const apps = systemApps(useMenuSections());
  if (!windows || windows.mode !== "full" || windows.narrow || pathname === PIECES_ROUTE) return null;
  const app = apps.find((candidate) => isInApp(candidate, pathname));
  const key = app ? `system:${app.key}` : activeApp?.startsWith("plugin:") ? activeApp : null;
  if (!key) return null;
  const title = app ? t(app.labelKey) : key.slice("plugin:".length);
  const path = `${pathname}${search}`;
  const toWindows = () => {
    windows.exitFullscreen();
    windows.open({ key, title, path, icon: app ? <SystemAppIcon app={app} /> : null });
    setActiveApp(null);
    navigate(PIECES_ROUTE);
  };
  return (
    <span className="ml-1 flex items-center" data-testid="topbar-window-controls">
      <PieceControls
        restore
        labels={{ close: t("windows.close", { name: title }), minimize: t("windows.minimize", { name: title }), zoom: t("windows.backToWindows", { name: title }) }}
        onClose={() => {
          windows.close(key);
          windows.exitFullscreen();
          setActiveApp(null);
          navigate(PIECES_ROUTE);
        }}
        onMinimize={() => {
          toWindows();
          windows.minimize(key);
        }}
        onZoom={toWindows}
      />
    </span>
  );
}
