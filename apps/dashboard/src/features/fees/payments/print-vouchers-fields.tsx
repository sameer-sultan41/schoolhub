"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import {
  Alert,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useClasses, useSections } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { FEE_INVOICES_QUERY_MODULE } from "@/services/modules/fee-invoices/fee-invoices-constant";
import {
  VOUCHER_PROVIDERS,
  VOUCHER_RUN_PERIODS_RESOURCE,
} from "@/services/modules/vouchers/vouchers-constant";
import { voucherRunOption } from "@/services/modules/vouchers/vouchers-helper";
import type { IssueVoucherRunFormValues } from "@/services/modules/vouchers/vouchers.schema";
import { BillSessionField } from "@/features/fees/shared/bill-session-field";
import { VOUCHER_PROVIDER_LABEL_KEY } from "@/features/fees/shared/voucher-labels";

export interface PrintVouchersFieldsProps {
  form: UseFormReturn<IssueVoucherRunFormValues>;
  canReadClasses: boolean;
  canReadSections: boolean;
}

/**
 * The session, one of its periods still owed (or its Bill now invoices), and the provider; then,
 * to print fewer at a time, a class and a section. Classes and sections are not limited to active
 * ones: a closed one's students can still owe.
 */
export function PrintVouchersFields({
  form,
  canReadClasses,
  canReadSections,
}: PrintVouchersFieldsProps) {
  const t = useTranslations("fees");
  const tRun = useTranslations("fees.payments.vouchers.run");
  const providerT = useTranslations("portal.fees");
  const tCommon = useTranslations("common");
  const sessionId = useWatch({ control: form.control, name: "academic_session_id" });
  const classId = useWatch({ control: form.control, name: "class_id" });

  const periods = useQuery({
    queryKey: queryKeys.list(FEE_INVOICES_QUERY_MODULE, VOUCHER_RUN_PERIODS_RESOURCE, {
      sessionId,
    }),
    queryFn: () => Services.vouchers.fetchVoucherRunPeriods(sessionId),
    enabled: sessionId !== "",
  });
  const classes = useClasses({ enabled: canReadClasses });
  const sections = useSections(canReadSections ? classId : "");

  return (
    <>
      <BillSessionField
        form={form}
        name="academic_session_id"
        onPick={() => {
          form.setValue("period_label", "");
        }}
      />
      {periods.isError && (
        <Alert variant="destructive" appearance="light">
          {tRun("periodsLoadError")}
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="period_label"
        label={tRun("period")}
        placeholder={
          periods.isPending && sessionId !== "" ? tCommon("loading") : tRun("choosePeriod")
        }
        options={(periods.data ?? []).map(({ period_label: label, invoice_count: count }) => ({
          id: voucherRunOption(label),
          name:
            label === null
              ? tRun("chargesOption", { count })
              : tRun("periodOption", { label, count }),
        }))}
        disabled={!periods.data}
        description={periods.data?.length === 0 ? tRun("noPeriods") : undefined}
      />
      <FormSelectField
        form={form}
        name="provider"
        label={t("invoices.voucherDialog.provider")}
        placeholder={t("invoices.voucherDialog.provider")}
        options={VOUCHER_PROVIDERS.map((id) => ({
          id,
          name: enumLabel(providerT, VOUCHER_PROVIDER_LABEL_KEY, id),
        }))}
      />
      {canReadClasses && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormSelectField
            form={form}
            name="class_id"
            label={tRun("class")}
            placeholder={tRun("allClasses")}
            emptyOption={{ value: FILTER_ALL, label: tRun("allClasses") }}
            options={classes.data ?? []}
            onPick={() => {
              form.setValue("section_id", "");
            }}
          />
          {canReadSections && (
            <FormSelectField
              form={form}
              name="section_id"
              label={tRun("section")}
              placeholder={tRun("allSections")}
              emptyOption={{ value: FILTER_ALL, label: tRun("allSections") }}
              options={sections.data ?? []}
              disabled={classId === ""}
            />
          )}
        </div>
      )}
      <FormField
        control={form.control}
        name="validity_days"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("invoices.voucherDialog.validity")}</FormLabel>
            <FormControl>
              <Input type="text" inputMode="numeric" autoComplete="off" {...field} />
            </FormControl>
            <FormDescription>{tRun("validityHint")}</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
