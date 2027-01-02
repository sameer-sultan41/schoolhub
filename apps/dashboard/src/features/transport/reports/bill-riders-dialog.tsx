"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { formatMonth } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  RIDERS_TO_BILL_RESOURCE,
  TRANSPORT_REPORTS_QUERY_MODULE,
} from "@/services/modules/transport/reports/transport-reports-constant";
import { toBillRidersInput } from "@/services/modules/transport/reports/transport-reports-helper";
import {
  createBillRidersSchema,
  type BillRidersFormValues,
} from "@/services/modules/transport/reports/transport-reports.schema";
import { BillRidersResult } from "./bill-riders-result";
import { useBillRiders } from "./use-bill-riders";

export interface BillRidersDialogProps {
  /** The month the dialog opens on, as `YYYY-MM`. */
  month: string;
  /** The campus the report was run for. */
  campusId: string | undefined;
  onOpenChange: (open: boolean) => void;
}

/**
 * Bill now for every rider of one month that no later invoice run would bill. It counts them
 * first, and whom it leaves out; the server chooses them again when the job runs. Mounted only
 * while open.
 */
export function BillRidersDialog({ month, campusId, onOpenChange }: BillRidersDialogProps) {
  const t = useTranslations("transport.reports.billRiders");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();

  const schema = useMemo(() => createBillRidersSchema({ monthInvalid: t("monthInvalid") }), [t]);
  const form = useForm<BillRidersFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { month },
  });
  const input = toBillRidersInput(useWatch({ control: form.control, name: "month" }), campusId);
  const run = useBillRiders(form, input);
  const count = useQuery({
    queryKey: queryKeys.list(TRANSPORT_REPORTS_QUERY_MODULE, RIDERS_TO_BILL_RESOURCE, {
      ...input,
    }),
    queryFn:
      input && !run.isStarted
        ? () => Services.transportReports.fetchRidersToBill(input)
        : skipToken,
  });
  const riders = count.data?.riders ?? 0;
  const noFeeStructure = count.data?.no_fee_structure ?? 0;
  const noPrice = count.data?.no_price ?? 0;

  if (run.isStarted) {
    return (
      <ResponsiveDialog open onOpenChange={onOpenChange}>
        <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t("title")}</ResponsiveDialogTitle>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody className="max-h-[65vh] overflow-y-auto pe-1">
            <BillRidersResult run={run} />
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t("done")}
            </Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    );
  }

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("intro")}
      form={form}
      onSubmit={run.handleSubmit}
      formError={run.formError}
      isPending={run.isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("submit", { count: riders })}
      submitDisabled={riders === 0}
    >
      <FormTextField
        form={form}
        name="month"
        type="month"
        label={t("month")}
        description={t("monthHint")}
      />
      {campusId && <p className="text-sm text-muted-foreground">{t("campusOnly")}</p>}
      {count.isError && (
        <Alert variant="destructive" appearance="light">
          <AlertDescription>
            {resolveErrorMessage(
              foldUnknownFieldErrors(count.error),
              tErrors,
              t("countError"),
              NON_FIELD,
            )}
          </AlertDescription>
        </Alert>
      )}
      {input && !count.isError && (
        <p role="status" className="text-sm font-medium text-foreground">
          {count.data
            ? t("count", { count: riders, month: formatMonth(input.month, locale) })
            : t("counting")}
        </p>
      )}
      {noFeeStructure > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("noFeeStructure", { count: noFeeStructure })}</AlertDescription>
        </Alert>
      )}
      {noPrice > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("noPrice", { count: noPrice })}</AlertDescription>
        </Alert>
      )}
    </FormDialogLayout>
  );
}
