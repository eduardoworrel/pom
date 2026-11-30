/**
 * The POM Cloud map: where the public networks are, how far they answer and
 * where this machine is. The world outline is bundled (`lib/worldOutline.ts`),
 * so nothing is fetched to draw it. Each network is a dot at the coordinates
 * it published: sized by its machines, coloured by the latency this node
 * measured (the bands of the table), ringed when it takes new members, dashed
 * and hollow when it runs another network protocol, a soft halo when it
 * published only its city. This machine is the "You" pin, with a line to each
 * network it is in.
 */
import clsx from "clsx";
import { useMemo, useState } from "react";
import { project, WORLD_LAND_PATH, WORLD_VIEWBOX } from "../lib/worldOutline";

export type MapLatency = number | "checking" | "failed" | undefined;

export interface MapNetwork {
  id: string;
  name: string;
  place: string;
  latitude: number;
  longitude: number;
  /** Published precision in metres; city level or coarser draws a halo. */
  accuracyM?: number;
  latency: MapLatency;
  machines?: number;
  vramMb?: number | null;
  models?: string[];
  joinable: boolean;
  /** It speaks another network protocol: shown, never joinable. */
  incompatible: boolean;
  /** This machine's role there, when it is a member. */
  role?: "worker" | "visitor" | "validator";
}

export interface MapViewer {
  latitude: number;
  longitude: number;
  label: string;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/** The colour of a latency, in the bands the network table uses. */
export function latencyColor(latency: MapLatency): string {
  if (typeof latency !== "number") return latency === "failed" ? "rgb(var(--rose))" : "rgb(var(--faint))";
  if (latency < 60) return "rgb(var(--lime))";
  if (latency < 150) return "rgb(var(--amber))";
  if (latency < 300) return "rgb(var(--relay))";
  return "rgb(var(--rose))";
}

/** Dot radius in viewBox units for a machine count (unknown is the smallest). */
export function dotRadius(machines: number | undefined): number {
  if (!machines || machines < 1) return 1.6;
  return Math.min(4.2, 1.6 + Math.sqrt(machines) * 0.45);
}

const HALO_FROM_M = 5_000;

export function CloudMap({ networks, viewer, selectedId, onSelect, onSetLocation, t }: {
  networks: MapNetwork[];
  viewer: MapViewer | null;
  selectedId?: string | null;
  onSelect: (id: string) => void;
  onSetLocation?: () => void;
  t: T;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const you = viewer ? project(viewer.latitude, viewer.longitude) : null;
  const placed = useMemo(
    () => networks.map((network) => ({ network, at: project(network.latitude, network.longitude) })),
    [networks],
  );
  const hover = placed.find((entry) => entry.network.id === hovered) ?? null;
  const { width, height } = WORLD_VIEWBOX;

  return (
    <div data-testid="cloud-map" className="relative w-full overflow-hidden rounded-xl border border-line bg-surface">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full"
        role="img"
        aria-label={t("cloudMap.label", { count: networks.length })}
      >
        <path d={WORLD_LAND_PATH} fill="rgb(var(--raised))" stroke="rgb(var(--line))" strokeWidth={0.25} strokeLinejoin="round" />
        {you && placed.filter(({ network }) => network.role).map(({ network, at }) => (
          <path
            key={`link-${network.id}`}
            data-testid={`cloud-link-${network.id}`}
            d={`M${you.x} ${you.y} Q ${(you.x + at.x) / 2} ${Math.min(you.y, at.y) - 12} ${at.x} ${at.y}`}
            fill="none"
            stroke={network.role === "worker" ? "rgb(var(--lime))" : network.role === "validator" ? "rgb(var(--iris))" : "rgb(var(--muted))"}
            strokeWidth={0.4}
            strokeDasharray={network.role === "worker" ? undefined : "1.2 1.2"}
          />
        ))}
        {placed.map(({ network, at }) => {
          const r = dotRadius(network.machines);
          const color = latencyColor(network.latency);
          const halo = (network.accuracyM ?? 0) >= HALO_FROM_M;
          const selected = selectedId === network.id;
          return (
            <g
              key={network.id}
              data-testid={`cloud-dot-${network.id}`}
              data-latency={typeof network.latency === "number" ? network.latency : network.latency ?? "unmeasured"}
              tabIndex={0}
              role="button"
              aria-label={t("cloudMap.dotLabel", { name: network.name, place: network.place })}
              onMouseEnter={() => setHovered(network.id)}
              onMouseLeave={() => setHovered((current) => (current === network.id ? null : current))}
              onFocus={() => setHovered(network.id)}
              onBlur={() => setHovered(null)}
              onClick={() => onSelect(network.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(network.id);
                }
              }}
              className="cursor-pointer outline-none"
            >
              {halo && <circle cx={at.x} cy={at.y} r={r * 2.6} fill={color} fillOpacity={0.14} />}
              {network.joinable && !network.incompatible && (
                <circle cx={at.x} cy={at.y} r={r + 1.1} fill="none" stroke="rgb(var(--aqua))" strokeWidth={0.35} />
              )}
              {network.incompatible
                ? <circle cx={at.x} cy={at.y} r={r} fill="none" stroke="rgb(var(--faint))" strokeWidth={0.45} strokeDasharray="0.8 0.6" />
                : <circle cx={at.x} cy={at.y} r={r} fill={color} fillOpacity={0.9} />}
              {(selected || hovered === network.id) && (
                <circle cx={at.x} cy={at.y} r={r + 2} fill="none" stroke="rgb(var(--fg))" strokeWidth={0.35} />
              )}
            </g>
          );
        })}
        {you && (
          <g data-testid="cloud-you" aria-hidden="true">
            <circle cx={you.x} cy={you.y} r={5} fill="rgb(var(--iris))" fillOpacity={0.12} />
            <circle cx={you.x} cy={you.y} r={2.2} fill="rgb(var(--iris))" stroke="rgb(var(--fg))" strokeWidth={0.6} />
          </g>
        )}
      </svg>

      {you && viewer && (
        <span
          className="pointer-events-none absolute -translate-y-1/2 rounded-md bg-iris px-1.5 py-0.5 font-mono text-[0.62rem] font-semibold text-ink"
          style={{ left: `calc(${(you.x / width) * 100}% + 10px)`, top: `${(you.y / height) * 100}%` }}
        >
          {t("cloudMap.you", { name: viewer.label })}
        </span>
      )}
      {!viewer && onSetLocation && (
        <button
          type="button"
          data-testid="cloud-set-location"
          onClick={onSetLocation}
          className="absolute right-3 top-3 rounded-lg border border-line bg-surface/90 px-2.5 py-1.5 text-[0.72rem] text-muted hover:border-line-strong hover:text-fg"
        >
          {t("cloudMap.setLocation")}
        </button>
      )}

      {hover && (
        <div
          role="tooltip"
          data-testid="cloud-hover"
          className="pointer-events-none absolute z-10 w-56 rounded-lg border border-line-strong bg-raised p-2.5 text-[0.72rem] shadow-panel"
          style={{
            left: `min(calc(${(hover.at.x / width) * 100}% + 12px), calc(100% - 15rem))`,
            top: `max(calc(${(hover.at.y / height) * 100}% - 4rem), 0.5rem)`,
          }}
        >
          <p className="flex items-center gap-1.5 font-display text-[0.85rem] font-semibold text-fg">
            {hover.network.name}
            {hover.network.role && <span className="rounded-full bg-fg/10 px-1.5 font-mono text-[0.58rem] uppercase text-muted">{t(`memberships.role.${hover.network.role}`)}</span>}
          </p>
          <p className="text-muted">{hover.network.place}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 font-mono">
            <span style={{ color: latencyColor(hover.network.latency) }}>
              {typeof hover.network.latency === "number" ? t("publicNetworks.latencyValue", { value: hover.network.latency }) : t(hover.network.latency === "failed" ? "publicNetworks.latencyFailed" : "cloudMap.notMeasured")}
            </span>
            {hover.network.machines != null && <span className="text-fg/80">{t("publicNetworks.nodeCount", { count: hover.network.machines })}</span>}
            {hover.network.vramMb != null && <span className="text-fg/80">{`${(hover.network.vramMb / 1024).toFixed(0)} GB`}</span>}
          </p>
          {hover.network.models && hover.network.models.length > 0 && (
            <p className="mt-1 truncate text-fg/80">{hover.network.models.slice(0, 2).join(", ")}{hover.network.models.length > 2 ? ` +${hover.network.models.length - 2}` : ""}</p>
          )}
          {hover.network.incompatible && <p className="mt-1 text-amber">{t("publicNetworks.incompatibleDetail")}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-2 text-[0.68rem] text-muted">
        {[
          ["rgb(var(--lime))", "< 60 ms"],
          ["rgb(var(--amber))", "< 150"],
          ["rgb(var(--relay))", "< 300"],
          ["rgb(var(--rose))", t("cloudMap.slower")],
          ["rgb(var(--faint))", t("cloudMap.notMeasured")],
        ].map(([color, label]) => (
          <span key={label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: color }} />{label}</span>
        ))}
        <span className="h-3 w-px bg-line-strong" />
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full ring-1 ring-aqua ring-offset-1 ring-offset-surface" />{t("cloudMap.open")}</span>
        <span className="flex items-center gap-1.5"><span className={clsx("h-2 w-2 rounded-full border border-dashed border-faint")} />{t("cloudMap.otherRelease")}</span>
        <span className="ml-auto hidden text-faint sm:inline">{t("cloudMap.sizeHint")}</span>
      </div>
    </div>
  );
}
