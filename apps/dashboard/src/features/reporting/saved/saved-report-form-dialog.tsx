"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useHasFixedDates } from "@/features/reporting/shared/use-has-fixed-dates";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useOpenerFocus } from "@/hooks/use-opener-focus";
import { Services, type ReportConfig, type ReportKey, type SavedReportRecord } from "@/services";
import {
  SAVED_REPORT_ERROR_FIELDS,
  SAVED_REPORT_NAME_MAX,
} from "@/services/modules/reporting/saved-reports/saved-reports-constant";
import {
  buildSavedReportFields,
  buildSavedReportUpdate,
  defaultSavedReportFormValues,
  recordToSavedReportFormValues,
} from "@/services/modules/reporting/saved-reports/saved-reports-helper";
import {
  createSavedReportFormSchema,
  type SavedReportFormValues,
} from "@/services/modules/reporting/saved-reports/saved-reports.schema";
import { isEmptyUpdate, SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { SharingFields } from "./sharing-fields";

/** The report as it is on screen, to save for the first time. */
export interface ReportToSave {
  key: ReportKey;
  /** The name the form starts with. */
  name: string;
  config: ReportConfig;
}

interface SaveNewProps {
  report: ReportToSave;
  record?: undefined;
  onClose: () => void;
}

interface EditSavedProps {
  record: SavedReportRecord;
  report?: undefined;
  onClose: () => void;
}

export type SavedReportFormDialogProps = SaveNewProps | EditSavedProps;

/** Saves a report under a name, or changes a saved one's name and sharing. Mounted only while
 * open, so every open is a fresh form. */
export function SavedReportFormDialog({ report, record, onClose }: SavedReportFormDialogProps) {
  const t = useTranslations("reporting.saved");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(SAVED_REPORTING_QUERY_MODULE);
  const restoreFocus = useOpenerFocus();
  const hasFixedDates = useHasFixedDates(
    record ? record.report_key : report.key,
    record ? record.config : report.config,
  );

  const schema = useMemo(
    () =>
      createSavedReportFormSchema({
        required: tCommon("requiredField"),
        roleRequired: t("form.roleRequired"),
      }),
    [t, tCommon],
  );
  const form = useForm<SavedReportFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record
      ? recordToSavedReportFormValues(record)
      : defaultSavedReportFormValues(report.name.slice(0, SAVED_REPORT_NAME_MAX)),
  });
  const { isDirty } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: SavedReportFormValues) => {
      if (!record) {
        return Services.savedReports.createSavedReport({
          ...buildSavedReportFields(values),
          report_key: report.key,
          config: report.config,
        });
      }
      const update = buildSavedReportUpdate(values, record);
      return isEmptyUpdate(update)
        ? null
        : Services.savedReports.updateSavedReport(record.id, update);
    },
    networkMode: "always",
    knownFields: SAVED_REPORT_ERROR_FIELDS,
    onSuccess: (saved) => {
      if (saved === null) return;
      invalidate();
      toast.success(t("form.done", { name: saved.name }));
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(record ? "form.editTitle" : "form.createTitle")}
      description={hasFixedDates ? t("form.fixedDates") : undefined}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !isDirty}
      onCloseFocus={restoreFocus}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("form.name")}
        maxLength={SAVED_REPORT_NAME_MAX}
        dir="auto"
      />
      <SharingFields form={form} record={record} />
    </FormDialogLayout>
  );
}
