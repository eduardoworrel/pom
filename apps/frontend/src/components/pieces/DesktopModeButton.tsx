/**
 * The desktop mode, beside the language in the top bar: how the dock opens
 * an app (`DesktopMode`, `windows.tsx`) - full screen, tiled windows or
 * windows placed by hand. Moving a window while tiled turns it to custom by
 * itself; this button is where the operator picks one.
 */
import clsx from "clsx";
import { AppWindow, LayoutGrid, Maximize, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/provider";
import { useWindows, type DesktopMode } from "./windows";

const MODES: { mode: DesktopMode; icon: LucideIcon }[] = [
  { mode: "full", icon: Maximize },
  { mode: "tiled", icon: LayoutGrid },
  { mode: "custom", icon: AppWindow },
];

export function DesktopModeButton() {
  const { t } = useI18n();
  const windows = useWindows();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!windows) return null;
  const current = MODES.find((entry) => entry.mode === windows.mode) ?? MODES[1];
  const label = `${t("desktopMode.label")}: ${t(`desktopMode.${current.mode}`)}`;
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        data-testid="desktop-mode"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((value) => !value)}
        className={clsx("flex h-6 w-7 items-center justify-center rounded-md transition-colors", open ? "bg-fg/15 text-fg" : "text-fg/85 hover:bg-fg/10 hover:text-fg")}
      >
        <current.icon className="h-[15px] w-[15px]" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t("desktopMode.label")}
          className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-lg border border-fg/10 bg-surface/85 p-1 shadow-lift backdrop-blur-2xl backdrop-saturate-150"
        >
          {MODES.map(({ mode, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={windows.mode === mode}
              onClick={() => {
                windows.setMode(mode);
                setOpen(false);
              }}
              className={clsx(
                "group flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-iris hover:text-white",
                windows.mode === mode ? "bg-fg/10 text-fg" : "text-fg",
              )}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-80" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-[0.82rem] font-medium">{t(`desktopMode.${mode}`)}</span>
                <span className="block text-[0.72rem] leading-snug text-muted group-hover:text-white/80">{t(`desktopMode.${mode}Hint`)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
