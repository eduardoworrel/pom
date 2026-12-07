// Audio models (speech to text, the Whisper plugin): the Deploy screen's
// "Audio model" mode and the audio rows of the Deployments screen. A whisper
// file found on the network's machines (`GET /api/ui/audio-machines`) is
// served by every chosen machine that holds it (`POST /api/ui/audio-deploy`);
// one replica per machine, no stages.
import { useQuery } from "@tanstack/react-query";
import { AudioLines } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../i18n/provider";
import { api, ApiError } from "../lib/api";
import { megabytes } from "../lib/format";
import { useInvalidate } from "../lib/queries";
import { useToast } from "../lib/toast";
import { Badge, Button, FullBleedHeader, Input } from "./ui";

export interface AudioFile {
  path: string;
  name: string;
  size_bytes: number;
  whisper: { size: string; multilingual: boolean };
}

export interface AudioMachine {
  node_id: string;
  hostname: string;
  audio_files: AudioFile[];
  service_status: string | null;
}

export interface AudioDeployment {
  deploy_id: string;
  name: string;
  file: string;
  recorded: boolean;
  serving: boolean;
  replicas: Array<{ node_id: string; hostname: string; status: string; in_flight: number | null }>;
}

export function useAudioDeployments() {
  return useQuery({
    queryKey: ["audio-deployments"],
    queryFn: () => api.get<{ deployments: AudioDeployment[] }>("/api/ui/audio-deployments"),
    refetchInterval: 10_000,
  });
}

/** The distinct files of the network: name + size is the identity across machines. */
export function filesOf(machines: AudioMachine[]): Array<AudioFile & { key: string }> {
  const seen = new Map<string, AudioFile & { key: string }>();
  for (const machine of machines) {
    for (const file of machine.audio_files) {
      const key = `${file.name}:${file.size_bytes}`;
      if (!seen.has(key)) seen.set(key, { ...file, key });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function AudioDeployStudio({ modeBar }: { modeBar: React.ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  const invalidate = useInvalidate();
  const machines = useQuery({
    queryKey: ["audio-machines"],
    queryFn: () => api.get<{ machines: AudioMachine[] }>("/api/ui/audio-machines"),
  });
  const list = machines.data?.machines ?? [];
  const files = useMemo(() => filesOf(list), [list]);
  const [fileKey, setFileKey] = useState("");
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const file = files.find((f) => f.key === fileKey) ?? null;
  const holders = file
    ? list.filter((m) => m.audio_files.some((f) => f.name === file.name && f.size_bytes === file.size_bytes))
    : [];

  async function deploy() {
    if (!file) return;
    setBusy(true);
    try {
      const answer = await api.post<{ deploy_id: string; failed: Array<{ hostname: string; error: string }> }>(
        "/api/ui/audio-deploy",
        { name: name.trim() || file.name, file: file.name, size_bytes: file.size_bytes, node_ids: chosen },
      );
      if (answer.failed.length > 0) {
        toast.warning(t("audioDeploy.partial"), answer.failed.map((f) => `${f.hostname}: ${f.error}`).join("; "));
      } else {
        toast.success(t("audioDeploy.done"));
      }
      invalidate();
    } catch (error) {
      toast.error(t("audioDeploy.failed"), error instanceof ApiError ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <FullBleedHeader title={t("audioDeploy.title")} subtitle={t("audioDeploy.subtitle")} actions={modeBar} />
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="panel max-w-3xl space-y-4 p-5" data-testid="audio-deploy">
          {machines.isLoading ? (
            <p className="text-sm text-muted">{t("audioDeploy.loading")}</p>
          ) : files.length === 0 ? (
            <p className="text-sm text-muted">{t("audioDeploy.noFiles")}</p>
          ) : (
            <>
              <label className="block text-sm">
                <span className="eyebrow">{t("audioDeploy.file")}</span>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-line bg-ink px-2 text-sm text-fg"
                  value={fileKey}
                  onChange={(e) => {
                    setFileKey(e.target.value);
                    setChosen([]);
                  }}
                >
                  <option value="">{t("audioDeploy.pickFile")}</option>
                  {files.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.name} - {f.whisper.size}
                      {f.whisper.multilingual ? "" : " (en)"} - {megabytes(f.size_bytes)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="eyebrow">{t("audioDeploy.name")}</span>
                <Input value={name} placeholder={file?.name ?? ""} onChange={(e) => setName(e.target.value)} />
              </label>
              {file && (
                <fieldset className="space-y-1">
                  <legend className="eyebrow">{t("audioDeploy.machines")}</legend>
                  <p className="text-[0.7rem] text-faint">{t("audioDeploy.machinesHint")}</p>
                  {holders.map((m) => (
                    <label key={m.node_id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        disabled={!m.service_status}
                        checked={chosen.includes(m.node_id)}
                        onChange={(e) =>
                          setChosen(e.target.checked ? [...chosen, m.node_id] : chosen.filter((id) => id !== m.node_id))
                        }
                      />
                      <span className="text-fg">{m.hostname}</span>
                      {m.service_status ? (
                        <Badge tone={m.service_status === "error" ? "rose" : "lime"}>{m.service_status}</Badge>
                      ) : (
                        <span className="text-[0.7rem] text-faint">{t("audioDeploy.noPlugin")}</span>
                      )}
                    </label>
                  ))}
                </fieldset>
              )}
              <Button variant="primary" disabled={!file || busy} onClick={() => void deploy()}>
                {t("audioDeploy.deploy")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function AudioDeploymentsTable({ deployments }: { deployments: AudioDeployment[] }) {
  const { t } = useI18n();
  const toast = useToast();
  const invalidate = useInvalidate();
  if (deployments.length === 0) return null;

  async function undeploy(deployment: AudioDeployment) {
    try {
      await api.post("/api/ui/audio-undeploy", { deploy_id: deployment.deploy_id });
      toast.success(t("audioTable.undeployed", { name: deployment.name }));
      invalidate();
    } catch (error) {
      toast.error(t("audioTable.undeployFailed"), error instanceof ApiError ? error.message : String(error));
    }
  }

  return (
    <section className="border-t border-line" data-testid="audio-deployments">
      <p className="eyebrow px-5 pt-4">{t("audioTable.title")}</p>
      <table className="w-full min-w-[72rem] text-sm">
        <tbody>
          {deployments.map((d) => (
            <tr key={d.deploy_id} className="border-b border-line align-top">
              <td className="px-5 py-3 font-mono text-[0.7rem] text-faint">{d.deploy_id}</td>
              <td className="px-5 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-fg">{d.name}</span>
                  <Badge tone="aqua">
                    <AudioLines className="mr-1 inline h-3 w-3" />
                    {t("audioTable.badge")}
                  </Badge>
                </div>
                <p className="mt-1 text-[0.7rem] text-muted">{d.file}</p>
              </td>
              <td className="px-5 py-3 text-[0.75rem] text-muted">
                {d.replicas.map((r) => `${r.hostname} (${r.status})`).join(", ") || "-"}
              </td>
              <td className="px-5 py-3">
                <Badge tone={d.serving ? "lime" : "amber"}>
                  {d.serving ? t("audioTable.serving") : t("audioTable.notServing")}
                </Badge>
              </td>
              <td className="px-5 py-3">
                <Button size="sm" variant="danger" onClick={() => void undeploy(d)}>
                  {t("audioTable.undeploy")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
