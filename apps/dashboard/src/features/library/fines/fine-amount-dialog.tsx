"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { refusalMessage } from "@/features/library/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { LIBRARY_FINE_AMOUNT_FIELDS } from "@/services/modules/library/fines/library-fines-constant";
import {
  createFineAmountFormSchema,
  type FineAmountFormValues,
} from "@/services/modules/library/fines/library-fines.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface FineAmountDialogProps {
  title: string;
  description: string;
  /** The amount now, or `""` for a fine nobody has priced. */
  amount: string;
  submitLabel: string;
  save: (amount: string) => Promise<unknown>;
  onOpenChange: (open: boolean) => void;
}

/** Sets a fine's amount, for a new fine and an edited one alike. Mounted by the caller only while
 * open, so every open is a fresh form. */
export function FineAmountDialog({
  title,
  description,
  amount,
  submitLabel,
  save,
  onOpenChange,
}: FineAmountDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const schema = useMemo(
    () => createFineAmountFormSchema({ amountInvalid: t("fines.form.amountInvalid") }),
    [t],
  );
  const form = useForm<FineAmountFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { amount },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: FineAmountFormValues) => save(values.amount.trim()),
    knownFields: LIBRARY_FINE_AMOUNT_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("fines.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: refusalMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={submitLabel}
    >
      <FormTextField
        form={form}
        name="amount"
        label={t("fines.form.amount")}
        inputMode="decimal"
        dir="ltr"
      />
    </FormDialogLayout>
  );
}
