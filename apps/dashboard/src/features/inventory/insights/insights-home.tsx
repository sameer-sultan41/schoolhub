"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Card, CardContent, EmptyState } from "@schoolhub/ui";
import { Lightbulb } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FilterSelect } from "@/components/filter-select";
import { isModuleDisabled } from "@/features/hr/shared/is-module-disabled";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { useUrlParams } from "@/hooks/use-url-params";
import { DEFAULT_LIST_PAGE_SIZE } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  INSIGHTS_CAMPUS_URL_KEY,
  MAINTENANCE_INSIGHTS_RESOURCE,
  MAINTENANCE_RULE,
  REORDER_INSIGHTS_RESOURCE,
  REORDER_RULE,
} from "@/services/modules/inventory/inventory-insights/inventory-insights-constant";
import { insightsCampus } from "@/services/modules/inventory/inventory-insights/inventory-insights-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { InsightPanel } from "./insight-panel";
import { MaintenanceTable } from "./maintenance-table";
import { ReorderTable } from "./reorder-table";

/**
 * `/inventory/insights`: what may need reordering, and which assets may be worth replacing. Both
 * only advise: nothing here creates an order. A school has each behind its own `ai.*` flag, which
 * the dashboard learns only from a 403 `module_disabled`: that panel hides, and with both off the
 * page says so. Gated on `inventory.insight.view`; the API enforces it.
 */
export function InsightsHome() {
  const t = useTranslations("inventory");
  const { data: user } = useCurrentUser();
  const { searchParams, setParams } = useUrlParams();
  const [reorderPage, setReorderPage] = useState(1);
  const [maintenancePage, setMaintenancePage] = useState(1);
  const campusId = insightsCampus(searchParams.get(INSIGHTS_CAMPUS_URL_KEY));
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const campuses = useCampuses({ enabled: canReadCampuses });

  const reorderParams = { page: reorderPage, pageSize: DEFAULT_LIST_PAGE_SIZE, campusId };
  const reorder = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, REORDER_INSIGHTS_RESOURCE, reorderParams),
    queryFn: () => Services.inventoryInsights.fetchReorderInsights(reorderParams),
    placeholderData: keepPreviousData,
  });
  const maintenanceParams = { page: maintenancePage, pageSize: DEFAULT_LIST_PAGE_SIZE, campusId };
  const maintenance = useQuery({
    queryKey: queryKeys.list(
      INVENTORY_QUERY_MODULE,
      MAINTENANCE_INSIGHTS_RESOURCE,
      maintenanceParams,
    ),
    queryFn: () => Services.inventoryInsights.fetchMaintenanceInsights(maintenanceParams),
    placeholderData: keepPreviousData,
  });

  const isReorderOff = isModuleDisabled(reorder.error);
  const isMaintenanceOff = isModuleDisabled(maintenance.error);

  function panels() {
    if (isReorderOff && isMaintenanceOff) {
      return (
        <Card>
          <CardContent>
            <EmptyState
              icon={Lightbulb}
              title={t("insights.off.title")}
              description={t("insights.off.description")}
            />
          </CardContent>
        </Card>
      );
    }
    return (
      <>
        <LookupGate
          canRead={canReadCampuses}
          noAccess={t("assets.lookups.campus.noAccess")}
          loadError={t("assets.lookups.campus.loadError")}
          query={campuses}
        >
          <FilterSelect
            label={t("assets.filters.campus")}
            allLabel={t("assets.filters.campusAll")}
            value={campusId}
            options={withStoredOption(campuses.data ?? [], campusId, t("assets.unavailable"))}
            onChange={(next) => {
              setReorderPage(1);
              setMaintenancePage(1);
              setParams({ [INSIGHTS_CAMPUS_URL_KEY]: next || null });
            }}
          />
        </LookupGate>
        {!isReorderOff && (
          <InsightPanel
            title={t("insights.reorder.title")}
            explanation={t("insights.reorder.explanation", {
              days: REORDER_RULE.windowDays,
              supply: REORDER_RULE.supplyDays,
            })}
            query={reorder}
            loadError={t("insights.loadError")}
            empty={t("insights.reorder.empty")}
            page={reorderPage}
            onPageChange={setReorderPage}
          >
            {(items) => <ReorderTable items={items} />}
          </InsightPanel>
        )}
        {!isMaintenanceOff && (
          <InsightPanel
            title={t("insights.maintenance.title")}
            explanation={t("insights.maintenance.explanation", {
              repairs: MAINTENANCE_RULE.repairs,
              months: MAINTENANCE_RULE.months,
            })}
            query={maintenance}
            loadError={t("insights.loadError")}
            empty={t("insights.maintenance.empty")}
            page={maintenancePage}
            onPageChange={setMaintenancePage}
          >
            {(items) => <MaintenanceTable items={items} />}
          </InsightPanel>
        )}
      </>
    );
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("insights.title")} description={t("insights.summary")} />
      </Toolbar>
      <div className="space-y-6">{panels()}</div>
    </>
  );
}
