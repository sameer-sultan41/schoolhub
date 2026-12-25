"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { FILTER_ALL } from "@/lib/constants";
import type { LibrarySettingsRecord } from "@/services";
import {
  isPositiveAmount,
  unavailableFeeHeadId,
} from "@/services/modules/library/settings/library-settings-helper";
import type { LibrarySettingsFormValues } from "@/services/modules/library/settings/library-settings.schema";

export interface FineSettingsFieldsProps {
  form: UseFormReturn<LibrarySettingsFormValues>;
  settings: LibrarySettingsRecord;
  canUpdate: boolean;
}

/** The overdue fine policy. A rate with no usable fee head is a warning, not an error: fines are
 * still recorded, and the head can be chosen later. */
export function FineSettingsFields({ form, settings, canUpdate }: FineSettingsFieldsProps) {
  const t = useTranslations("library");
  const [rate, feeHeadId] = useWatch({
    control: form.control,
    name: ["overdue_rate_per_day", "fine_fee_head_id"],
  });

  const unavailableId = unavailableFeeHeadId(settings);
  const feeHeads = settings.fine_fee_head_options.map(({ id, code, name }) => ({
    id,
    name: t("settings.fines.feeHeadOption", { name, code }),
  }));
  // Kept as a choice, so opening and saving the form never clears it unseen.
  if (unavailableId) {
    feeHeads.push({ id: unavailableId, name: t("settings.fines.feeHeadUnavailable") });
  }

  const isUnavailableChosen = unavailableId !== null && feeHeadId === unavailableId;
  const warning = isUnavailableChosen
    ? t("settings.fines.unavailableWarning")
    : isPositiveAmount(rate) && feeHeadId === ""
      ? t("settings.fines.noFeeHeadWarning")
      : null;
  const amountField = { form, inputMode: "decimal", dir: "ltr", disabled: !canUpdate } as const;

  return (
    <>
      <FormTextField
        {...amountField}
        name="overdue_rate_per_day"
        label={t("settings.fines.rate")}
        description={t("settings.fines.rateHint")}
      />
      <FormTextField
        form={form}
        name="grace_days"
        label={t("settings.fines.graceDays")}
        inputMode="numeric"
        dir="ltr"
        disabled={!canUpdate}
      />
      <FormTextField
        {...amountField}
        name="overdue_fine_cap"
        label={t("settings.fines.cap")}
        description={t("settings.fines.capHint")}
      />
      <FormTextField
        {...amountField}
        name="blocking_threshold"
        label={t("settings.fines.threshold")}
        description={t("settings.fines.thresholdHint")}
      />
      <div className="space-y-4 sm:col-span-2">
        <FormSelectField
          form={form}
          name="fine_fee_head_id"
          label={t("settings.fines.feeHead")}
          placeholder={t("settings.fines.feeHead")}
          options={feeHeads}
          emptyOption={{ value: FILTER_ALL, label: t("settings.fines.noFeeHead") }}
          disabled={!canUpdate}
          description={feeHeads.length === 0 ? t("settings.fines.noFeeHeadsHint") : undefined}
        />
        {warning && (
          <Alert variant="warning" appearance="light">
            {warning}
          </Alert>
        )}
      </div>
    </>
  );
}
