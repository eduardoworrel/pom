/**
 * The screen POM shows while a plugin screen is still opening: the Pieces
 * wallpaper's animation (`PuzzleBackdrop`, the four POM pieces locking in the
 * night sky), looping faster, with the plugin's name under it. It replaces both the empty gap of a module still being imported and the
 * advertising card of a plugin that has not answered yet.
 */
import { useI18n } from "../i18n/provider";
import { pluginDisplayName } from "../lib/pluginUi";
import { PuzzleBackdrop } from "./PuzzleBackdrop";

export function PluginLoading({ code, title, detail }: { code?: string; title?: string; detail?: string }) {
  const { t, locale } = useI18n();
  return (
    <main data-testid="plugin-loading-piece" role="status" className="relative flex h-full min-h-[18rem] flex-col items-center justify-end overflow-hidden bg-[#06040f] px-5 pb-[12%]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_10%,#1a1035_0%,#0a0718_55%,#05030c_100%)]" />
      <PuzzleBackdrop loop speed={2.2} />
      <div className="relative text-center text-white">
        <p className="font-display text-base font-semibold">
          {title ?? (code ? t("plugins.loadingNamed", { name: pluginDisplayName(code, locale) }) : t("plugins.loading"))}
        </p>
        <p className="mt-1 text-xs text-white/60">{detail ?? t("plugins.loadingHint")}</p>
      </div>
    </main>
  );
}
