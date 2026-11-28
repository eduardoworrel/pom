import { CheckCircle2, Download, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "../i18n/provider";
import {
  machinePlugin,
  runMachineAction,
  type ClusterMachine,
  type MachinePlugin,
  useMachinesPlugins,
} from "../lib/pluginCluster";
import { Modal } from "./Confirm";
import { Badge, Button, Input } from "./ui";

type Ready = Extract<MachinePlugin, { kind: "ready" }>;
type Run = { state: "running" } | { state: "done" } | { state: "failed"; message: string };
/** Failures this screen raises itself, worded; anything else is the node's text. */
const KNOWN_ERRORS = ["no_compatible_release", "license_key_required", "license_does_not_grant_plugin"];

/**
 * One plugin across the cluster: the version on this machine and on every
 * worker that delegated its management, and the step each can take (install
 * the newest release for that machine, update it, or activate the license
 * there). The admin acts on one row or checks several and applies once; each
 * machine runs on its own and reports its own result. A worker that did not
 * delegate is listed, greyed, with why.
 */
export function PluginClusterDialog({
  open,
  code,
  name,
  repositoryUrl,
  requiresLicense,
  machines,
  onClose,
}: {
  open: boolean;
  code: string;
  name: string;
  repositoryUrl: string | null;
  requiresLicense: boolean;
  machines: ClusterMachine[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const results = useMachinesPlugins(machines, open);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [licenseKey, setLicenseKey] = useState("");

  const keyOf = (machine: ClusterMachine) => machine.nodeId ?? "self";
  const stateOf = (machine: ClusterMachine): MachinePlugin => {
    const result = results.get(keyOf(machine));
    if (!result || result.isLoading) return { kind: "loading" };
    if (result.isError || !result.data) {
      return { kind: "error", message: result.error instanceof Error ? result.error.message : t("plugins.cluster.unreachable") };
    }
    return machinePlugin(code, repositoryUrl, requiresLicense, result.data.statuses, result.data.repositories);
  };
  const actionable = machines.filter((machine) => {
    const state = stateOf(machine);
    return !machine.withheld && state.kind === "ready" && state.action !== null && runs[keyOf(machine)]?.state !== "running";
  });
  const chosen = actionable.filter((machine) => selected.has(keyOf(machine)));
  const needsKey = chosen.some((machine) => (stateOf(machine) as Ready).action?.type === "activate-license");

  async function run(targets: ClusterMachine[]) {
    await Promise.all(targets.map(async (machine) => {
      const state = stateOf(machine);
      if (state.kind !== "ready" || !state.action) return;
      const key = keyOf(machine);
      setRuns((current) => ({ ...current, [key]: { state: "running" } }));
      try {
        await runMachineAction(machine, code, state.action, licenseKey);
        setRuns((current) => ({ ...current, [key]: { state: "done" } }));
        setSelected((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setRuns((current) => ({ ...current, [key]: { state: "failed", message: KNOWN_ERRORS.includes(message) ? t(`plugins.cluster.error.${message}`) : message } }));
      }
      await queryClient.invalidateQueries({ queryKey: ["cluster-plugins", key] });
    }));
    await queryClient.invalidateQueries({ queryKey: ["plugins"] });
  }

  function actionLabel(action: NonNullable<Ready["action"]>): string {
    switch (action.type) {
      case "install-github":
        return action.version ? t("plugins.cluster.installVersion", { version: action.version }) : t("plugins.cluster.install");
      case "activate-license":
        return t("plugins.cluster.activate");
      default:
        return t("plugins.cluster.updateTo", { version: action.version });
    }
  }

  function toggle(machine: ClusterMachine) {
    const key = keyOf(machine);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <Modal
      open={open}
      size="lg"
      title={t("plugins.cluster.title", { name })}
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t("plugins.cluster.close")}</Button>
          <Button
            variant="primary"
            data-testid="plugin-cluster-apply"
            disabled={chosen.length === 0 || (needsKey && !licenseKey.trim())}
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => void run(chosen)}
          >
            {t("plugins.cluster.apply", { count: chosen.length })}
          </Button>
        </>
      )}
    >
      <div className="space-y-3">
        <p className="text-xs leading-relaxed text-muted">{t("plugins.cluster.subtitle")}</p>
        <div className="flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={actionable.length === 0}
            onClick={() => setSelected(new Set(actionable.map(keyOf)))}
          >
            {t("plugins.cluster.selectAll")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void queryClient.invalidateQueries({ queryKey: ["cluster-plugins"] })}
          >
            {t("plugins.cluster.reload")}
          </Button>
        </div>
        <ul className="divide-y divide-line rounded-lg border border-line" data-testid="plugin-cluster-machines">
          {machines.map((machine) => {
            const key = keyOf(machine);
            const state = machine.withheld ? null : stateOf(machine);
            const runState = runs[key];
            const action = state?.kind === "ready" ? state.action : null;
            const canAct = !!action && runState?.state !== "running";
            return (
              <li key={key} data-testid={`plugin-cluster-row-${key}`} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${machine.withheld ? "opacity-60" : ""}`}>
                <input
                  type="checkbox"
                  aria-label={t("plugins.cluster.select", { name: machine.name })}
                  disabled={!canAct}
                  checked={canAct && selected.has(key)}
                  onChange={() => toggle(machine)}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fg">
                    {machine.name}
                    {machine.nodeId === null && <span className="ml-2 text-[0.68rem] text-faint">{t("plugins.cluster.thisMachine")}</span>}
                  </p>
                  <p className="text-[0.7rem] text-faint">
                    {machine.withheld
                      ? t("plugins.cluster.notDelegated")
                      : state?.kind === "loading"
                        ? t("plugins.cluster.loading")
                        : state?.kind === "error"
                          ? <span className="text-rose">{state.message}</span>
                          : state?.version
                            ? t("plugins.cluster.installed", { version: state.version })
                            : t("plugins.cluster.notInstalled")}
                  </p>
                  {runState?.state === "failed" && <p role="alert" className="break-words text-[0.7rem] text-rose">{runState.message}</p>}
                </div>
                {state?.kind === "ready" && !action && state.version && runState?.state !== "running" && (
                  <Badge tone="aqua">{t("plugins.cluster.current")}</Badge>
                )}
                {runState?.state === "done" && <CheckCircle2 aria-label={t("plugins.cluster.done")} className="h-4 w-4 text-aqua" />}
                {runState?.state === "failed" && <XCircle aria-hidden="true" className="h-4 w-4 text-rose" />}
                {action && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={runState?.state === "running"}
                    disabled={action.type === "activate-license" && !licenseKey.trim()}
                    icon={runState?.state === "failed" ? <RotateCcw className="h-3 w-3" /> : <Download className="h-3 w-3" />}
                    onClick={() => void run([machine])}
                  >
                    {runState?.state === "failed" ? t("plugins.cluster.retry") : actionLabel(action)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {requiresLicense && (
          <label className="block space-y-1">
            <span className="text-xs text-fg">{t("plugins.cluster.licenseKey")}</span>
            <Input
              type="password"
              autoComplete="off"
              name="cluster-license-key"
              value={licenseKey}
              onChange={(event) => setLicenseKey(event.target.value)}
            />
            <span className="block text-[0.68rem] text-faint">{t("plugins.cluster.licenseKeyHint")}</span>
          </label>
        )}
      </div>
    </Modal>
  );
}
