"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type TemplateOverrideRecord } from "@/services";
import { NOTIFICATION_TEMPLATES_QUERY_MODULE } from "@/services/modules/notification-templates/notification-templates-constant";

const PREVIEW_RESOURCE = "preview";

export interface TemplatePreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  override: TemplateOverrideRecord;
}

/**
 * The saved override rendered with `[variable]` in place of each value (`:preview`). Nothing is
 * sent. Cached under the module key, so saving the override refetches it.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function TemplatePreviewDialog({
  open,
  onOpenChange,
  override,
}: TemplatePreviewDialogProps) {
  const t = useTranslations("communication.templates.preview");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const query = useQuery({
    queryKey: queryKeys.detail(NOTIFICATION_TEMPLATES_QUERY_MODULE, PREVIEW_RESOURCE, override.id),
    queryFn: () => Services.notificationTemplates.previewTemplateOverride(override.id),
  });

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent closeLabel={tCommon("close")} className="sm:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t("title", { name: override.name })}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="flex flex-col gap-3 pb-6">
          <p className="text-xs text-muted-foreground">{t("hint")}</p>
          {query.isPending && <Skeleton className="h-24 w-full" />}
          {query.isError && (
            <LoadErrorCard
              message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
              onRetry={() => {
                void query.refetch();
              }}
            />
          )}
          {query.data && (
            <div className="flex flex-col gap-2 rounded-md border border-border p-3">
              {query.data.subject && (
                <p className="text-sm font-semibold text-foreground">{query.data.subject}</p>
              )}
              <p className="text-sm whitespace-pre-wrap text-foreground">{query.data.body}</p>
            </div>
          )}
        </ResponsiveDialogBody>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
