"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { hasPermission } from "@/lib/permissions";
import { ApiError, Services } from "@/services";
import {
  VOUCHER_RUN_CLASS_FIELD,
  VOUCHER_RUN_ERROR_FIELDS,
  VOUCHER_RUN_SECTION_FIELD,
  VOUCHER_VALIDITY_DAYS_MAX,
} from "@/services/modules/vouchers/vouchers-constant";
import { buildIssueVoucherRunInput } from "@/services/modules/vouchers/vouchers-helper";
import {
  createIssueVoucherRunFormSchema,
  defaultIssueVoucherRunFormValues,
  type IssueVoucherRunFormValues,
} from "@/services/modules/vouchers/vouchers.schema";
import { PrintVouchersFields } from "./print-vouchers-fields";

export interface PrintVouchersDialogProps {
  onClose: () => void;
  /** The server accepted the run: its job is now the one to watch. */
  onStarted: (jobId: string) => void;
}

/**
 * Asks which period's vouchers to issue and print. The server decides which invoices that covers
 * and refuses none (422 under the period) or too many (its count and limit in `meta`).
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function PrintVouchersDialog({ onClose, onStarted }: PrintVouchersDialogProps) {
  const t = useTranslations("fees");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();
  const canReadClasses = hasPermission(user, "school.class.view");
  const canReadSections = canReadClasses && hasPermission(user, "school.section.view");

  const schema = useMemo(
    () =>
      createIssueVoucherRunFormSchema({
        required: tCommon("requiredField"),
        validity: t("invoices.voucherDialog.validityInvalid", { max: VOUCHER_VALIDITY_DAYS_MAX }),
      }),
    [t, tCommon],
  );
  const form = useForm<IssueVoucherRunFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultIssueVoucherRunFormValues(),
  });
  const idempotencyKey = useIdempotencyKey(form);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: IssueVoucherRunFormValues) =>
      Services.vouchers.issueVoucherRun(
        buildIssueVoucherRunInput(values),
        idempotencyKey.current(),
      ),
    networkMode: "always",
    knownFields: [
      ...VOUCHER_RUN_ERROR_FIELDS,
      ...(canReadClasses ? [VOUCHER_RUN_CLASS_FIELD] : []),
      ...(canReadSections ? [VOUCHER_RUN_SECTION_FIELD] : []),
    ],
    describeError: (error) => {
      if (!(error instanceof ApiError)) return undefined;
      const { invoice_count: count, invoice_limit: limit } = error.meta;
      return typeof count === "number" && typeof limit === "number"
        ? t("payments.vouchers.run.tooMany", { count, limit })
        : undefined;
    },
    onSuccess: ({ jobId }) => {
      idempotencyKey.clear();
      onStarted(jobId);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("payments.vouchers.run.title")}
      description={t("payments.vouchers.run.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("payments.vouchers.run.starting")}
      submitLabel={t("payments.vouchers.run.submit")}
    >
      <PrintVouchersFields
        form={form}
        canReadClasses={canReadClasses}
        canReadSections={canReadSections}
      />
    </FormDialogLayout>
  );
}
