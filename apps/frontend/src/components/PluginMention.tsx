// `@` in the Chat composer: lists this node's plugins with tools (from
// `pom.plugins`); picking one adds it to the conversation's open plugins.
// The chips show the open ones, each removable.
import { Puzzle, X } from "lucide-react";
import { useI18n } from "../i18n/provider";
import type { McpPluginInfo } from "../lib/mcpClient";

/** The `@word` being typed at the end of the draft, or null. */
export function mentionQuery(draft: string): string | null {
  const match = /(?:^|\s)@([\w-]*)$/.exec(draft);
  return match ? match[1] : null;
}

/** The draft without the trailing `@word`. */
export function withoutMention(draft: string): string {
  return draft.replace(/(^|\s)@[\w-]*$/, "$1");
}

/** The plugins the `@word` matches, in the order the list shows them. */
export function mentionMatches(plugins: McpPluginInfo[], query: string): McpPluginInfo[] {
  return plugins.filter((plugin) => plugin.code.toLowerCase().startsWith(query.toLowerCase()));
}

export function PluginMentionList({
  plugins,
  query,
  active = 0,
  onPick,
}: {
  plugins: McpPluginInfo[];
  query: string;
  /** The highlighted option (moved with the arrow keys; Enter or Tab picks it). */
  active?: number;
  onPick: (code: string) => void;
}) {
  const { t } = useI18n();
  const shown = mentionMatches(plugins, query);
  return (
    <div role="listbox" aria-label={t("chatPlugins.mentionLabel")} className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-72 max-w-full overflow-y-auto rounded-lg border border-line bg-surface shadow-lift">
      {shown.length === 0 ? (
        <div className="px-3 py-2 text-xs text-muted">{t("chatPlugins.none")}</div>
      ) : (
        shown.map((plugin, index) => (
          <button
            key={plugin.code}
            type="button"
            role="option"
            aria-selected={index === active}
            ref={index === active ? (node) => node?.scrollIntoView?.({ block: "nearest" }) : undefined}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(plugin.code);
            }}
            className={`flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-raised${index === active ? " bg-raised" : ""}`}
          >
            <span className="font-mono text-xs text-fg">@{plugin.code}</span>
            <span className="text-[0.7rem] text-muted">{plugin.summary}</span>
          </button>
        ))
      )}
    </div>
  );
}

export function PluginChips({ codes, onRemove }: { codes: string[]; onRemove: (code: string) => void }) {
  const { t } = useI18n();
  if (codes.length === 0) return null;
  return (
    <div aria-label={t("chatPlugins.active")} className="flex flex-wrap gap-1 px-1 pb-1">
      {codes.map((code) => (
        <span key={code} className="flex items-center gap-1 rounded-full border border-iris/40 bg-iris/[0.08] px-2 py-0.5 text-[0.7rem] text-iris">
          <Puzzle className="h-3 w-3" />@{code}
          <button type="button" aria-label={t("chatPlugins.remove", { code })} onClick={() => onRemove(code)} className="rounded-full hover:text-fg">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
