"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { DescriptionField } from "@/features/library/shared/description-field";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { FILTER_ALL } from "@/lib/constants";
import { Services, type BookCategoryRecord } from "@/services";
import {
  CATEGORY_ERROR_FIELDS,
  CATEGORY_NAME_MAX,
} from "@/services/modules/library/categories/categories-constant";
import {
  buildCategoryInput,
  buildCategoryUpdate,
  defaultCategoryFormValues,
  parentChoices,
  recordToCategoryFormValues,
} from "@/services/modules/library/categories/categories-helper";
import {
  createCategoryFormSchema,
  type CategoryFormValues,
} from "@/services/modules/library/categories/categories.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface CategoryFormDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The category to edit; omitted to add one. */
  record?: BookCategoryRecord;
}

/** Adds a book category, or edits one. Mounted by the caller only while open, so every open is a
 * fresh form. */
export function CategoryFormDialog({ onOpenChange, record }: CategoryFormDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const categoriesQuery = useBookCategories();
  const parents = useMemo(
    () => parentChoices(categoriesQuery.data ?? [], record?.id),
    [categoriesQuery.data, record?.id],
  );

  const schema = useMemo(
    () => createCategoryFormSchema({ required: tCommon("requiredField") }),
    [tCommon],
  );
  const form = useForm<CategoryFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToCategoryFormValues(record) : defaultCategoryFormValues(),
  });
  const { isDirty } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CategoryFormValues) =>
      record
        ? Services.bookCategories.updateCategory(record.id, buildCategoryUpdate(values, record))
        : Services.bookCategories.createCategory(buildCategoryInput(values)),
    knownFields: CATEGORY_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("categories.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t(record ? "categories.form.editTitle" : "categories.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !isDirty}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("categories.form.name")}
        maxLength={CATEGORY_NAME_MAX}
        dir="auto"
      />
      <FormSelectField
        form={form}
        name="parent_id"
        label={t("categories.form.parent")}
        placeholder={t("categories.form.parent")}
        options={parents}
        emptyOption={{ value: FILTER_ALL, label: t("categories.form.noParent") }}
        description={categoriesQuery.isError ? t("categories.optionsLoadError") : undefined}
      />
      <DescriptionField form={form} name="description" label={t("categories.form.description")} />
    </FormDialogLayout>
  );
}
