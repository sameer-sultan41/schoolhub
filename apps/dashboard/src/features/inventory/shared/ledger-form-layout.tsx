"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import type { LedgerSubmit } from "./use-ledger-submit";

export interface LedgerFormLayoutProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  submit: LedgerSubmit;
  /** Whether an attempt got no answer; the dialog then offers only to send it again. */
  isUnknown: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  submitLabel: string;
  submittingLabel: string;
  /** Holds a new attempt back; never the retry of an unanswered one. */
  submitDisabled?: boolean;
  /** The fields, locked by the caller while `submit.isLocked`. */
  children: ReactNode;
}

/** The dialog around a form that moves stock: held open while a request is out, and after a lost
 * answer it says so and offers to send the same request again. Mounted only while open. */
export function LedgerFormLayout<TValues extends FieldValues>({
  form,
  submit,
  isUnknown,
  onOpenChange,
  title,
  description,
  submitLabel,
  submittingLabel,
  submitDisabled = false,
  children,
}: LedgerFormLayoutProps<TValues>) {
  const t = useTranslations("inventory.form");
  const tCommon = useTranslations("common");

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      form={form}
      onSubmit={submit.handleSubmit}
      formError={submit.formError}
      isPending={submit.isPending}
      submittingLabel={submittingLabel}
      submitLabel={isUnknown ? tCommon("retry") : submitLabel}
      submitDisabled={submitDisabled && !isUnknown}
      closeDisabled={submit.isPending}
    >
      {isUnknown && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("outcomeUnknown")}</AlertDescription>
        </Alert>
      )}
      {children}
    </FormDialogLayout>
  );
}
