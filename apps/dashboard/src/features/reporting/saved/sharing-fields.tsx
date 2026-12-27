"use client";

import { useMemo } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { ChoicesLoadError } from "@/features/reporting/shared/choices-load-error";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type SavedReportRecord } from "@/services";
import {
  SAVED_REPORT_ROLES_RESOURCE,
  SAVED_REPORT_VISIBILITIES,
} from "@/services/modules/reporting/saved-reports/saved-reports-constant";
import type { SavedReportFormValues } from "@/services/modules/reporting/saved-reports/saved-reports.schema";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";

export interface SharingFieldsProps {
  form: UseFormReturn<SavedReportFormValues>;
  /** The report being edited, whose role may no longer be on offer. */
  record?: SavedReportRecord;
}

/** Who else sees a saved report, and what they see in it. */
export function SharingFields({ form, record }: SharingFieldsProps) {
  const t = useTranslations("reporting.saved");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const visibility = useWatch({ control: form.control, name: "visibility" });

  const roles = useQuery({
    queryKey: queryKeys.list(SAVED_REPORTING_QUERY_MODULE, SAVED_REPORT_ROLES_RESOURCE),
    queryFn: visibility === "role" ? () => Services.savedReports.fetchSharingRoles() : skipToken,
  });
  const roleOptions = useMemo(() => {
    const offered = (roles.data ?? []).map(({ id, label }) => ({ id, name: label }));
    if (!record?.shared_role_id) return offered;
    const { shared_role_id: storedId, shared_role_name: storedName } = record;
    if (offered.some(({ id }) => id === storedId)) return offered;
    return [{ id: storedId, name: storedName ?? t("roleGone") }, ...offered];
  }, [roles.data, record, t]);

  return (
    <>
      <FormSelectField
        form={form}
        name="visibility"
        label={t("form.visibility")}
        placeholder={t("form.visibility")}
        options={SAVED_REPORT_VISIBILITIES.map((id) => ({ id, name: t(`visibility.${id}`) }))}
      />
      {visibility === "role" && (
        <>
          <FormSelectField
            form={form}
            name="shared_role_id"
            label={t("form.role")}
            placeholder={roles.isPending ? tCommon("loading") : t("form.chooseRole")}
            options={roleOptions}
          />
          {roles.isError && (
            <ChoicesLoadError
              message={resolveErrorMessage(roles.error, tErrors, t("form.rolesError"))}
              onRetry={() => {
                void roles.refetch();
              }}
            />
          )}
        </>
      )}
      {visibility !== "private" && (
        <Alert variant="info" appearance="light">
          <AlertDescription>{t("form.ownRows")}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
