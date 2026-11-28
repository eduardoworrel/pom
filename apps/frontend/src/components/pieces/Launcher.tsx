/**
 * The Pieces launcher, like the macOS Applications folder on the Dock: the
 * Pieces icon opens a translucent panel in the middle of the screen with the
 * apps installed here that are closed now (the ones on the Pieces desktop),
 * a search field, and one click to start an app; the POM screens taken off
 * the dock come first, so a removed icon is never out of reach, (`PiecesProvider.launch`,
 * which opens it in a window outside full screen mode). Esc, a click outside
 * or a second click on the Pieces icon closes it.
 */
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n/provider";
import { usePieces } from "./PiecesProvider";
import { AppIcon } from "./shared";
import { SystemAppIcon, type SystemApp } from "./systemApps";

export function Launcher({ screens = [], onOpenScreen, onClose }: {
  /** POM screens taken off the dock, so they can still be opened. */
  screens?: SystemApp[];
  onOpenScreen?: (app: SystemApp) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { plugins, isOpen, nameOf, entryOf, engines, launch } = usePieces();
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const words = query.trim().toLocaleLowerCase();
  const shownScreens = screens.filter((app) => !words || t(app.labelKey).toLocaleLowerCase().includes(words));
  const apps = plugins.filter((plugin) => !isOpen(plugin) && (!words || nameOf(plugin).toLocaleLowerCase().includes(words) || plugin.code.includes(words)));

  return createPortal(
    <div
      data-testid="pieces-launcher"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]"
      onPointerDown={(event) => {
        if (!panel.current?.contains(event.target as Node)) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-label={t("nav.pieces")}
        className="pom-widget flex max-h-[min(36rem,80vh)] w-[min(44rem,100%)] flex-col overflow-hidden"
      >
        <div className="relative px-4 pb-2 pt-4">
          <Search className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            ref={field}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && apps.length > 0) {
                launch(apps[0]);
                onClose();
              }
            }}
            placeholder={t("launcher.search")}
            aria-label={t("launcher.search")}
            className="w-full rounded-lg border border-fg/10 bg-fg/5 py-2 pl-9 pr-3 text-sm text-fg outline-none placeholder:text-muted focus:border-iris/60"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 pb-4 pt-2">
          {shownScreens.length > 0 && (
            <ul data-testid="launcher-screens" className="mb-2 grid grid-cols-3 gap-2 border-b border-fg/10 pb-3 sm:grid-cols-5">
              {shownScreens.map((app) => (
                <li key={app.key}>
                  <button
                    type="button"
                    data-testid={`launcher-screen-${app.key}`}
                    onClick={() => {
                      onOpenScreen?.(app);
                      onClose();
                    }}
                    className="flex w-full flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors hover:bg-fg/10 focus-visible:bg-fg/10 focus-visible:outline-none"
                  >
                    <SystemAppIcon app={app} />
                    <span className="w-full truncate text-xs font-medium text-fg">{t(app.labelKey)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {apps.length === 0 && shownScreens.length > 0 ? null : apps.length === 0 ? (
            <p className="px-2 py-10 text-center text-sm text-muted">{words ? t("launcher.noMatch") : t("launcher.allOpen")}</p>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {apps.map((plugin) => (
                <li key={plugin.code}>
                  <button
                    type="button"
                    data-testid={`launcher-app-${plugin.code}`}
                    onClick={() => {
                      launch(plugin);
                      onClose();
                    }}
                    className="flex w-full flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors hover:bg-fg/10 focus-visible:bg-fg/10 focus-visible:outline-none"
                  >
                    <span className="transition-transform duration-150 group-hover:scale-105">
                      <AppIcon plugin={plugin} engine={engines.has(plugin.code)} dim={false} storeIcon={entryOf(plugin.code)?.icon_url} />
                    </span>
                    <span className="w-full truncate text-xs font-medium text-fg">{nameOf(plugin)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
