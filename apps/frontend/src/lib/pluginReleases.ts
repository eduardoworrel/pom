/** Choosing among a GitHub-installed plugin's releases (Plugins screen, "Check for updates"). */
import type { GithubRepository, GithubRepositoryRelease } from "./types";

/** `v1.2.0` and `1.2.0` are the same version when deciding between install and update. */
export function sameVersion(tag: string, version: string | null | undefined): boolean {
  return Boolean(version) && tag.replace(/^v/i, "") === version!.replace(/^v/i, "");
}

/** Releases this node can install, from newest to oldest. */
export function compatibleReleases(repository: GithubRepository): GithubRepositoryRelease[] {
  return repository.releases
    .filter((release) => release.available_for_node)
    .map((release, index) => ({ release, index }))
    .sort((left, right) => {
      const a = left.release.published_at ? Date.parse(left.release.published_at) : Number.NaN;
      const b = right.release.published_at ? Date.parse(right.release.published_at) : Number.NaN;
      if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return b - a;
      return left.index - right.index;
    })
    .map(({ release }) => release);
}

