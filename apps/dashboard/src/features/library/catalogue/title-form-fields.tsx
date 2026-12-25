"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { PhotoUploadField } from "@/components/photo-upload-field";
import { DescriptionField } from "@/features/library/shared/description-field";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { FILTER_ALL } from "@/lib/constants";
import type { BookTitleRecord } from "@/services";
import { BOOK_COVER_MIME_TYPES, BOOK_COVER_PURPOSE } from "@/services/modules/files/files-constant";
import { categoryOptions } from "@/services/modules/library/categories/categories-helper";
import {
  TITLE_EDITION_MAX,
  TITLE_ISBN_MAX,
  TITLE_LANGUAGE_MAX,
  TITLE_PUBLISHER_MAX,
  TITLE_TEXT_MAX,
  TITLE_YEAR_DIGITS,
} from "@/services/modules/library/titles/titles-constant";
import type { TitleFormValues } from "@/services/modules/library/titles/titles.schema";

/** The dialog is mounted once per open, so an upload's result always belongs to it. */
const SAME_SESSION = () => () => true;

export interface TitleFormFieldsProps {
  form: UseFormReturn<TitleFormValues>;
  record?: BookTitleRecord;
  /** A `useState` setter, so it is stable (the upload field's effect depends on it). */
  onUploadingChange: (uploading: boolean) => void;
}

/** The title form's inputs, each with its own error message. */
export function TitleFormFields({ form, record, onUploadingChange }: TitleFormFieldsProps) {
  const t = useTranslations("library");
  const [title, coverFileId] = useWatch({
    control: form.control,
    name: ["title", "cover_file_id"],
  });
  const categoriesQuery = useBookCategories();
  const categories = useMemo(
    () => categoryOptions(categoriesQuery.data ?? []),
    [categoriesQuery.data],
  );

  return (
    <>
      <FormTextField
        form={form}
        name="title"
        label={t("catalogue.form.title")}
        maxLength={TITLE_TEXT_MAX}
        dir="auto"
      />
      <FormTextField
        form={form}
        name="subtitle"
        label={t("catalogue.form.subtitle")}
        maxLength={TITLE_TEXT_MAX}
        dir="auto"
      />
      <FormTextField
        form={form}
        name="authors"
        label={t("catalogue.form.authors")}
        maxLength={TITLE_TEXT_MAX}
        description={t("catalogue.form.authorsHint")}
        dir="auto"
      />
      <div className="space-y-2">
        <PhotoUploadField
          form={form}
          uploadPurpose={BOOK_COVER_PURPOSE}
          fileIdField="cover_file_id"
          fallbackName={title}
          label={t("catalogue.form.cover")}
          accept={BOOK_COVER_MIME_TYPES.join(",")}
          savedPhotoFileId={record?.cover_file_id}
          savedPhotoUrl={record?.cover_url}
          onUploadStart={SAME_SESSION}
          onUploadingChange={onUploadingChange}
        />
        {coverFileId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              form.setValue("cover_file_id", "", { shouldDirty: true });
            }}
          >
            {t("catalogue.form.removeCover")}
          </Button>
        )}
      </div>
      <FormSelectField
        form={form}
        name="book_category_id"
        label={t("catalogue.form.category")}
        placeholder={t("catalogue.form.category")}
        options={categories}
        emptyOption={{ value: FILTER_ALL, label: t("catalogue.form.noCategory") }}
        description={categoriesQuery.isError ? t("categories.optionsLoadError") : undefined}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="isbn"
          label={t("catalogue.form.isbn")}
          maxLength={TITLE_ISBN_MAX}
          dir="ltr"
        />
        <FormTextField
          form={form}
          name="publication_year"
          label={t("catalogue.form.year")}
          maxLength={TITLE_YEAR_DIGITS}
          inputMode="numeric"
          dir="ltr"
        />
        <FormTextField
          form={form}
          name="publisher"
          label={t("catalogue.form.publisher")}
          maxLength={TITLE_PUBLISHER_MAX}
          dir="auto"
        />
        <FormTextField
          form={form}
          name="edition"
          label={t("catalogue.form.edition")}
          maxLength={TITLE_EDITION_MAX}
          dir="auto"
        />
        <FormTextField
          form={form}
          name="language"
          label={t("catalogue.form.language")}
          maxLength={TITLE_LANGUAGE_MAX}
          dir="auto"
        />
      </div>
      <DescriptionField form={form} name="description" label={t("catalogue.form.description")} />
    </>
  );
}
