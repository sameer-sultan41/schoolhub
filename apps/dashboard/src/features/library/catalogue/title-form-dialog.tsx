"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookTitleRecord } from "@/services";
import {
  TITLE_ERROR_FIELDS,
  TITLES_RESOURCE,
} from "@/services/modules/library/titles/titles-constant";
import {
  buildTitleInput,
  buildTitleUpdate,
  defaultTitleFormValues,
  recordToTitleFormValues,
} from "@/services/modules/library/titles/titles-helper";
import {
  createTitleFormSchema,
  type TitleFormValues,
} from "@/services/modules/library/titles/titles.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { TitleFormFields } from "./title-form-fields";

export interface TitleFormDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The title to edit; omitted to add one. */
  record?: BookTitleRecord;
}

/** Adds a catalogue title, or edits one. Save waits for a cover still uploading. Mounted by the
 * caller only while open, so every open is a fresh form. */
export function TitleFormDialog({ onOpenChange, record }: TitleFormDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const [isCoverUploading, setIsCoverUploading] = useState(false);

  const schema = useMemo(
    () =>
      createTitleFormSchema({
        required: tCommon("requiredField"),
        yearInvalid: t("catalogue.form.yearInvalid"),
      }),
    [t, tCommon],
  );
  const form = useForm<TitleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToTitleFormValues(record) : defaultTitleFormValues(),
  });
  const { isDirty } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: TitleFormValues) =>
      record
        ? Services.bookTitles.updateTitle(record.id, buildTitleUpdate(values, record))
        : Services.bookTitles.createTitle(buildTitleInput(values)),
    knownFields: TITLE_ERROR_FIELDS,
    onSuccess: (saved) => {
      // An AI search result shows this entry and never requests it.
      queryClient.setQueryData(
        queryKeys.detail(LIBRARY_QUERY_MODULE, TITLES_RESOURCE, saved.id),
        saved,
      );
      invalidate();
      toast.success(t("catalogue.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t(record ? "catalogue.form.editTitle" : "catalogue.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={isCoverUploading || (record !== undefined && !isDirty)}
    >
      <TitleFormFields form={form} record={record} onUploadingChange={setIsCoverUploading} />
    </FormDialogLayout>
  );
}
