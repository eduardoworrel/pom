/**
 * The Pieces wallpaper, chosen on Settings > Appearance and kept on the node
 * (`/api/ui/appearance`, `crates/node/src/backend/webui/appearance.rs`), so
 * every browser that opens this machine sees the same desktop: the POM puzzle
 * animation (the default), an Unsplash photo or one of the images added here.
 * The operator's Unsplash Access Key is kept there too. A change made in one
 * page of the panel (the Appearance window) reaches the others (Pieces in the
 * shell) through a `storage` event on `WALLPAPER_REV`.
 */
import { useCallback, useEffect, useState } from "react";
import { api, postRaw, requestBlob } from "./api";
import { storageKey } from "./brand";

export type WallpaperChoice =
  | { kind: "default" }
  | { kind: "unsplash"; url: string; thumb: string; author: string; authorUrl: string; photoUrl: string }
  | { kind: "own"; id: string };

export interface OwnImage {
  id: string;
  name: string;
  size: number;
  content_type: string;
  added_at: number;
}

export interface AppearanceState {
  wallpaper: WallpaperChoice;
  unsplash_key: string | null;
  images: OwnImage[];
}

const ROUTE = "/api/ui/appearance";
/** Bumped after every change, so the panel's other pages read the node again. */
const WALLPAPER_REV = storageKey("wallpaper.rev");
const CHANGED = "pom-appearance-changed";
/** Unsplash asks every app to say where it is used from (`utm_source`). */
export const UNSPLASH_UTM = "?utm_source=pom&utm_medium=referral";

function announce() {
  try {
    localStorage.setItem(WALLPAPER_REV, String(Date.now()));
  } catch {
    // Blocked storage: the other pages see the change on their next load.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const appearanceApi = {
  get: () => api.get<AppearanceState>(ROUTE),
  async save(update: { wallpaper?: WallpaperChoice; unsplash_key?: string }) {
    const state = await api.post<AppearanceState>(ROUTE, update);
    announce();
    return state;
  },
  async addImages(files: File[]): Promise<OwnImage[]> {
    const added: OwnImage[] = [];
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      added.push(await postRaw<OwnImage>(`${ROUTE}/images?name=${encodeURIComponent(file.name)}`, file));
    }
    if (added.length) announce();
    return added;
  },
  async deleteImage(id: string) {
    await api.del(`${ROUTE}/images/${encodeURIComponent(id)}`);
    announce();
  },
  imageBlob: (id: string) => requestBlob(`${ROUTE}/images/${encodeURIComponent(id)}`),
};

/** The node's appearance state, read again whenever any page of the panel changes it. */
export function useAppearance(): { state: AppearanceState | null; reload: () => void } {
  const [state, setState] = useState<AppearanceState | null>(null);
  const reload = useCallback(() => {
    appearanceApi.get().then(setState, () => setState((current) => current ?? { wallpaper: { kind: "default" }, unsplash_key: null, images: [] }));
  }, []);
  useEffect(() => {
    reload();
    const onStorage = (event: StorageEvent) => event.key === WALLPAPER_REV && reload();
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGED, reload);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(CHANGED, reload);
    };
  }, [reload]);
  return { state, reload };
}

/** An object URL for one of the node's images, revoked when no longer drawn. */
export function useImageUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let live = true;
    let made: string | null = null;
    appearanceApi.imageBlob(id).then(
      (blob) => {
        made = URL.createObjectURL(blob);
        if (live) setUrl(made);
        else URL.revokeObjectURL(made);
      },
      () => live && setUrl(null),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  return url;
}

/** What Pieces draws: the wallpaper's image, or `null` for the default animation. */
export function useWallpaper(): { choice: WallpaperChoice; url: string | null } {
  const { state } = useAppearance();
  const choice = state?.wallpaper ?? { kind: "default" };
  const ownUrl = useImageUrl(choice.kind === "own" ? choice.id : null);
  return { choice, url: choice.kind === "unsplash" ? choice.url : choice.kind === "own" ? ownUrl : null };
}

// ── Unsplash ────────────────────────────────────────────────────────────────

/** The categories offered, each an Unsplash search. */
export const UNSPLASH_CATEGORIES = ["nature", "space", "mountains", "ocean", "city", "abstract", "forest", "minimal"] as const;

export interface UnsplashPhoto {
  id: string;
  urls: { full: string; regular: string; small: string };
  user: { name: string; links: { html: string } };
  links: { html: string; download_location: string };
}

/** A page of landscape photos for `query`, from the Unsplash API with the operator's key. */
export async function searchUnsplash(query: string, key: string, page = 1): Promise<UnsplashPhoto[]> {
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&orientation=landscape&per_page=18&page=${page}`;
  const response = await fetch(url, { headers: { Authorization: `Client-ID ${key}`, "Accept-Version": "v1" } });
  if (!response.ok) throw new Error(response.status === 401 ? "unsplash_key" : `unsplash_${response.status}`);
  const body = (await response.json()) as { results: UnsplashPhoto[] };
  return body.results ?? [];
}

/** Unsplash's guidelines: tell it when a photo is used. Best effort. */
export function reportUnsplashUse(photo: UnsplashPhoto, key: string) {
  void fetch(photo.links.download_location, { headers: { Authorization: `Client-ID ${key}` } }).catch(() => undefined);
}

export function unsplashChoice(photo: UnsplashPhoto): WallpaperChoice {
  return {
    kind: "unsplash",
    url: `${photo.urls.full}&w=2560&q=80&fit=max`,
    thumb: photo.urls.small,
    author: photo.user.name,
    authorUrl: `${photo.user.links.html}${UNSPLASH_UTM}`,
    photoUrl: `${photo.links.html}${UNSPLASH_UTM}`,
  };
}
