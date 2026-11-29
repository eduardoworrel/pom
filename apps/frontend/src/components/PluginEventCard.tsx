// A plugin event (MCP `notifications/message` from an open plugin) drawn in
// the Chat transcript: the plugin, the event type and its payload.
import { Puzzle } from "lucide-react";
import { useI18n } from "../i18n/provider";
import type { PluginEvent } from "../lib/mcpClient";

function payloadText(payload: unknown): string {
  if (payload == null) return "";
  if (typeof payload === "string") return payload;
  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
}

export function PluginEventCard({ event }: { event: PluginEvent }) {
  const { t } = useI18n();
  const text = payloadText(event.payload);
  return (
    <div data-testid="plugin-event-card" role="note" className="mx-auto w-full max-w-xl rounded-lg border border-line bg-raised px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5 text-muted">
        <Puzzle className="h-3.5 w-3.5 text-iris" />
        <span>{t("chatPlugins.event", { plugin: event.plugin })}</span>
        {event.type && <span className="font-mono text-faint">{event.type}</span>}
      </div>
      {text && (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[0.7rem] text-fg">{text}</pre>
      )}
    </div>
  );
}
