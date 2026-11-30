/**
 * The tab row over the deploy screens, like the other screens' tabs: Deploy
 * (`/deploy`, the Deploy Studio) and History (`/deployments`). A demonstration
 * visitor, who cannot open the history, gets no row.
 */
import { History, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/provider";
import { isDemoUser } from "../lib/session";
import { Tabs } from "./ui";

type Tab = "/deploy" | "/deployments";

export function DeployTabs({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  if (isDemoUser()) return <>{children}</>;
  const value: Tab = pathname === "/deployments" ? "/deployments" : "/deploy";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs<Tab>
        label={t("nav.deployments")}
        value={value}
        onChange={(next) => navigate(next === "/deploy" && pathname === "/deploy" ? `/deploy${search}` : next)}
        items={[
          { value: "/deploy", label: t("nav.deployments"), icon: <Rocket className="h-3.5 w-3.5" /> },
          { value: "/deployments", label: t("nav.history"), icon: <History className="h-3.5 w-3.5" /> },
        ]}
        className="shrink-0"
      />
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
