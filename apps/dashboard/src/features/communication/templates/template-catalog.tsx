"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Badge, Button, EmptyState, Label, Skeleton, Switch } from "@schoolhub/ui";
import { FileText } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FilterSelect } from "@/components/filter-select";
import { LoadErrorCard } from "@/components/load-error-card";
import { NOTIFICATION_CHANNEL_LABEL_KEY } from "@/features/communication/communication-labels";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUrlParams } from "@/hooks/use-url-params";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type NotificationChannel } from "@/services";
import { NOTIFICATION_CHANNELS } from "@/services/modules/notification-preferences/notification-preferences-constant";
import {
  NOTIFICATION_TEMPLATES_QUERY_MODULE,
  PLATFORM_TEMPLATES_RESOURCE,
  TEMPLATE_OVERRIDES_RESOURCE,
} from "@/services/modules/notification-templates/notification-templates-constant";

import { ResetTemplateDialog } from "./reset-template-dialog";
import {
  buildCatalogGroups,
  filterCatalogGroups,
  type TemplateCatalogRow,
  type TemplateRowState,
} from "./template-catalog-row";
import { TemplateEditorDialog } from "./template-editor-dialog";
import { TemplatePreviewDialog } from "./template-preview";
import { TemplateTextDialog } from "./template-text-dialog";

/** The URL keys for the channel filter and the "overridden only" switch (ADR-0024). */
const CHANNEL_PARAM = "channel";
const OVERRIDDEN_PARAM = "overridden";
const OVERRIDDEN_ON = "1";

type TemplateAction = "view" | "edit" | "preview" | "reset";

const STATE_BADGE: Record<TemplateRowState, "secondary" | "success" | "outline"> = {
  default: "secondary",
  overridden: "success",
  inactive: "outline",
};

/** The actions a row offers: anyone may read the text and preview a saved override; changing
 * it takes `communication.template.update`. */
function rowActions(row: TemplateCatalogRow, canUpdate: boolean): TemplateAction[] {
  const actions: TemplateAction[] = ["view"];
  if (canUpdate) actions.push("edit");
  if (row.override) actions.push("preview");
  if (canUpdate && row.override) actions.push("reset");
  return actions;
}

/**
 * `/communication/templates`: every platform template (G1), grouped by event, a row per channel,
 * marked Default or Overridden by the school's `en` override. Filters by channel and to overridden
 * rows only, both in the URL. Text is edited in English only (G13).
 */
export function TemplateCatalog() {
  const t = useTranslations("communication.templates");
  const tCommunication = useTranslations("communication");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const canUpdate = hasPermission(user, "communication.template.update");
  const { searchParams, setParams } = useUrlParams();
  const rawChannel = searchParams.get(CHANNEL_PARAM) ?? "";
  const channel = NOTIFICATION_CHANNELS.find((value) => value === rawChannel) ?? "";
  const overriddenOnly = searchParams.get(OVERRIDDEN_PARAM) === OVERRIDDEN_ON;
  const [target, setTarget] = useState<{ action: TemplateAction; row: TemplateCatalogRow } | null>(
    null,
  );

  const defaults = useQuery({
    queryKey: queryKeys.list(NOTIFICATION_TEMPLATES_QUERY_MODULE, PLATFORM_TEMPLATES_RESOURCE, {}),
    queryFn: () => Services.notificationTemplates.listPlatformTemplates(),
  });
  const overrides = useQuery({
    queryKey: queryKeys.list(NOTIFICATION_TEMPLATES_QUERY_MODULE, TEMPLATE_OVERRIDES_RESOURCE, {}),
    queryFn: () => Services.notificationTemplates.listTemplateOverrides(),
  });
  const failed = defaults.isError ? defaults : overrides.isError ? overrides : null;
  const groups =
    defaults.data && overrides.data
      ? filterCatalogGroups(buildCatalogGroups(defaults.data, overrides.data), {
          channel,
          overriddenOnly,
        })
      : null;
  const channelLabel = (value: NotificationChannel) =>
    enumLabel(tCommunication, NOTIFICATION_CHANNEL_LABEL_KEY, value);
  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <FilterSelect
            label={t("filters.channel")}
            allLabel={t("filters.allChannels")}
            value={channel}
            options={NOTIFICATION_CHANNELS.map((value) => ({
              id: value,
              name: channelLabel(value),
            }))}
            onChange={(value) => {
              setParams({ [CHANNEL_PARAM]: value || null });
            }}
          />
          <div className="flex items-center gap-2">
            <Switch
              id="templates-overridden-only"
              checked={overriddenOnly}
              onCheckedChange={(checked) => {
                setParams({ [OVERRIDDEN_PARAM]: checked ? OVERRIDDEN_ON : null });
              }}
            />
            <Label htmlFor="templates-overridden-only">{t("filters.overriddenOnly")}</Label>
          </div>
        </div>
        {failed && (
          <LoadErrorCard
            message={resolveErrorMessage(failed.error, tErrors, t("loadError"))}
            onRetry={() => {
              void defaults.refetch();
              void overrides.refetch();
            }}
          />
        )}
        {!failed && !groups && <Skeleton className="h-48 w-full" />}
        {groups?.length === 0 && (
          <EmptyState icon={FileText} title={t("emptyTitle")} description={t("emptyDescription")} />
        )}
        {groups?.map((group) => (
          <section
            key={group.code}
            aria-labelledby={`template-${group.code}`}
            className="rounded-lg border border-border"
          >
            <header className="flex flex-col gap-0.5 border-b border-border px-4 py-3">
              <h2 id={`template-${group.code}`} className="text-sm font-semibold text-foreground">
                {group.description || group.code}
              </h2>
              <code dir="ltr" className="text-xs text-muted-foreground">
                {group.code}
              </code>
            </header>
            <ul className="divide-y divide-border">
              {group.rows.map((row) => (
                <li
                  key={row.key}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                  aria-label={t("rowLabel", {
                    template: group.description || group.code,
                    channel: channelLabel(row.platform.channel),
                  })}
                >
                  <span className="flex items-center gap-2 text-sm text-foreground">
                    {channelLabel(row.platform.channel)}
                    <Badge
                      variant={STATE_BADGE[row.state]}
                      appearance={row.state === "inactive" ? undefined : "light"}
                    >
                      {t(`state.${row.state}`)}
                    </Badge>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {rowActions(row, canUpdate).map((action) => (
                      <Button
                        key={action}
                        size="sm"
                        variant={action === "reset" ? "outline-danger" : "outline"}
                        onClick={() => {
                          setTarget({ action, row });
                        }}
                      >
                        {t(
                          action === "edit" && !row.override
                            ? "actions.override"
                            : `actions.${action}`,
                        )}
                      </Button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {target?.action === "view" && (
        <TemplateTextDialog open onOpenChange={close} row={target.row} />
      )}
      {target?.action === "edit" && (
        <TemplateEditorDialog
          open
          onOpenChange={close}
          platform={target.row.platform}
          override={target.row.override}
        />
      )}
      {target?.action === "preview" && target.row.override && (
        <TemplatePreviewDialog open onOpenChange={close} override={target.row.override} />
      )}
      {target?.action === "reset" && target.row.override && (
        <ResetTemplateDialog open onOpenChange={close} override={target.row.override} />
      )}
    </>
  );
}
