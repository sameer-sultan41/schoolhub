"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { FormTextField } from "@/components/form-text-field";
import type { LibrarySettingsRecord } from "@/services";
import {
  ACCESSION_PATTERN_EXAMPLE,
  NUMBER_PATTERN_MAX,
  NUMBER_PATTERN_TOKEN,
  REMINDERS_MAX,
} from "@/services/modules/library/settings/library-settings-constant";
import type { LibrarySettingsFormValues } from "@/services/modules/library/settings/library-settings.schema";
import { FineSettingsFields } from "./fine-settings-fields";

export interface LibrarySettingsFieldsProps {
  form: UseFormReturn<LibrarySettingsFormValues>;
  settings: LibrarySettingsRecord;
  /** False for a viewer who may read the settings but not change them. */
  canUpdate: boolean;
}

/** The settings form's inputs, grouped by what they decide. */
export function LibrarySettingsFields({ form, settings, canUpdate }: LibrarySettingsFieldsProps) {
  const t = useTranslations("library");
  const numberField = { form, inputMode: "numeric", dir: "ltr", disabled: !canUpdate } as const;
  const patternField = {
    form,
    dir: "ltr",
    disabled: !canUpdate,
    maxLength: NUMBER_PATTERN_MAX,
  } as const;

  return (
    <>
      <SettingsGroup title={t("settings.loans.title")}>
        <FormTextField
          {...numberField}
          name="student_max_books"
          label={t("settings.loans.studentMaxBooks")}
        />
        <FormTextField
          {...numberField}
          name="staff_max_books"
          label={t("settings.loans.staffMaxBooks")}
        />
        <FormTextField
          {...numberField}
          name="student_loan_days"
          label={t("settings.loans.studentLoanDays")}
        />
        <FormTextField
          {...numberField}
          name="staff_loan_days"
          label={t("settings.loans.staffLoanDays")}
        />
        <FormTextField
          {...numberField}
          name="max_renewals"
          label={t("settings.loans.maxRenewals")}
        />
        <FormTextField
          form={form}
          name="reminder_days_before"
          label={t("settings.loans.reminders")}
          description={t("settings.loans.remindersHint", { max: REMINDERS_MAX })}
          dir="ltr"
          disabled={!canUpdate}
        />
      </SettingsGroup>
      <SettingsGroup title={t("settings.fines.title")}>
        <FineSettingsFields form={form} settings={settings} canUpdate={canUpdate} />
      </SettingsGroup>
      <SettingsGroup title={t("settings.numbers.title")}>
        <FormTextField
          {...patternField}
          name="accession_pattern"
          label={t("settings.numbers.accession")}
          description={t("settings.numbers.hint", {
            token: NUMBER_PATTERN_TOKEN,
            example: ACCESSION_PATTERN_EXAMPLE,
          })}
        />
        <FormTextField
          {...patternField}
          name="member_no_pattern"
          label={t("settings.numbers.member")}
        />
      </SettingsGroup>
    </>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="text-base font-semibold text-foreground">{title}</legend>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}
