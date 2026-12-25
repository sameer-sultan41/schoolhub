"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { Services, type BookCopyRecord } from "@/services";
import { COPY_ERROR_FIELDS } from "@/services/modules/library/copies/copies-constant";
import {
  buildCopyInput,
  buildCopyUpdate,
  defaultCopyFormValues,
  recordToCopyFormValues,
} from "@/services/modules/library/copies/copies-helper";
import {
  createCopyFormSchema,
  type CopyFormValues,
} from "@/services/modules/library/copies/copies.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { CopyFormFields } from "./copy-form-fields";

export interface CopyFormDialogProps {
  titleId: string;
  onOpenChange: (open: boolean) => void;
  /** The copy to edit; omitted to add one. */
  record?: BookCopyRecord;
}

/** Adds a copy of a title, or edits one, over the title's sheet. Mounted by the caller only while
 * open, so every open is a fresh form. */
export function CopyFormDialog({ titleId, onOpenChange, record }: CopyFormDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const isEdit = record !== undefined;
  const schema = useMemo(
    () =>
      createCopyFormSchema(
        {
          required: tCommon("requiredField"),
          priceInvalid: t("copies.form.priceInvalid"),
        },
        { accessionRequired: isEdit },
      ),
    [t, tCommon, isEdit],
  );
  const form = useForm<CopyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToCopyFormValues(record) : defaultCopyFormValues(),
  });
  const { isDirty } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CopyFormValues) =>
      record
        ? Services.bookCopies.updateCopy(record.id, buildCopyUpdate(values, record))
        : Services.bookCopies.createCopy(buildCopyInput(values, titleId)),
    knownFields: COPY_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("copies.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      nested
      onOpenChange={onOpenChange}
      title={t(record ? "copies.form.editTitle" : "copies.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isEdit && !isDirty}
    >
      <CopyFormFields form={form} record={record} />
    </FormDialogLayout>
  );
}
