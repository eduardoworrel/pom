/**
 * The wallpaper chosen on Settings > Appearance, drawn to fill its parent:
 * a photo (with its Unsplash credit when `credit`), an image added on the
 * node, or one of the POM animations. Pieces draws it behind the desk; the
 * shell draws it behind every other screen in full screen mode, so the
 * translucent screens show it too. Nothing until it is ready, so nothing older
 * flashes first.
 */
import { useI18n } from "../../i18n/provider";
import type { Wallpaper } from "../../lib/wallpaper";
import { useWallpaper } from "../../lib/wallpaper";
import { NetworkBackdrop } from "../NetworkBackdrop";
import { PuzzleBackdrop } from "../PuzzleBackdrop";

export function WallpaperView({ wallpaper, credit = false }: { wallpaper: Wallpaper; credit?: boolean }) {
  const { t } = useI18n();
  return (
    <>
    {!wallpaper.ready ? null : wallpaper.url ? (
      <>
        <div
          data-testid="pieces-wallpaper"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url("${wallpaper.url}")` }}
        />
        {credit && wallpaper.credit && (
          // Unsplash asks that its photos name their author.
          <a
            href={wallpaper.credit.photoUrl}
            target="_blank"
            rel="noreferrer"
            className="absolute bottom-2 left-3 z-20 rounded bg-black/40 px-2 py-0.5 text-[0.65rem] text-white/80 backdrop-blur hover:text-white"
          >
            {t("appearance.photoBy", { name: wallpaper.credit.author })} · Unsplash
          </a>
        )}
      </>
    ) : (
      <>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_10%,#1a1035_0%,#0a0718_55%,#05030c_100%)]" />
        {wallpaper.choice.kind === "default" && wallpaper.choice.animation === "network" ? <NetworkBackdrop /> : <PuzzleBackdrop />}
      </>
    )}
    </>
  );
}

/** The shell's own copy, reading the node's choice itself. */
export function ShellWallpaper() {
  const wallpaper = useWallpaper();
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[#06040f]">
      <WallpaperView wallpaper={wallpaper} />
    </div>
  );
}
