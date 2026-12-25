"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import {
  COPY_CONDITION_LABEL_KEY,
  COPY_STATUS_LABEL_KEY,
} from "@/features/library/shared/copy-labels";
import { useCampuses } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { BookCopyRecord, BookCopyStatus } from "@/services";
import {
  COPY_ACCESSION_MAX,
  COPY_BARCODE_MAX,
  COPY_CONDITIONS,
  COPY_SHELF_MAX,
  ISSUED_COPY_STATUS,
  MANUAL_COPY_STATUSES,
} from "@/services/modules/library/copies/copies-constant";
import type { CopyFormValues } from "@/services/modules/library/copies/copies.schema";

export interface CopyFormFieldsProps {
  form: UseFormReturn<CopyFormValues>;
  record?: BookCopyRecord;
}

/** The copy form's inputs. `issued` is never a choice: a loan sets it, and a return clears it. */
export function CopyFormFields({ form, record }: CopyFormFieldsProps) {
  const t = useTranslations("library");
  const campusesQuery = useCampuses({ isActive: true });
  const isIssued = record?.status === ISSUED_COPY_STATUS;

  const campuses = (campusesQuery.data ?? []).map(({ id, name }) => ({ id, name }));
  // A campus deactivated since still holds the copy, so it stays the shown choice.
  const saved = record?.campus_id
    ? { id: record.campus_id, name: record.campus_name ?? record.campus_id }
    : null;
  if (saved && !campuses.some((campus) => campus.id === saved.id)) campuses.push(saved);

  const statuses: readonly BookCopyStatus[] = isIssued
    ? [ISSUED_COPY_STATUS]
    : MANUAL_COPY_STATUSES;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="accession_no"
          label={t("copies.form.accessionNo")}
          maxLength={COPY_ACCESSION_MAX}
          description={record ? undefined : t("copies.form.accessionHint")}
          dir="ltr"
        />
        <FormTextField
          form={form}
          name="barcode"
          label={t("copies.form.barcode")}
          maxLength={COPY_BARCODE_MAX}
          dir="ltr"
        />
      </div>
      <FormSelectField
        form={form}
        name="campus_id"
        label={t("copies.form.campus")}
        placeholder={t("copies.form.campus")}
        options={campuses}
        emptyOption={{ value: FILTER_ALL, label: t("copies.sharedCampus") }}
        description={campusesQuery.isError ? t("copies.form.campusesLoadError") : undefined}
      />
      <FormTextField
        form={form}
        name="shelf_location"
        label={t("copies.form.shelf")}
        maxLength={COPY_SHELF_MAX}
        dir="auto"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormSelectField
          form={form}
          name="condition"
          label={t("copies.form.condition")}
          placeholder={t("copies.form.condition")}
          options={COPY_CONDITIONS.map((condition) => ({
            id: condition,
            name: enumLabel(t, COPY_CONDITION_LABEL_KEY, condition),
          }))}
        />
        <FormSelectField
          form={form}
          name="status"
          label={t("copies.form.status")}
          placeholder={t("copies.form.status")}
          options={statuses.map((status) => ({
            id: status,
            name: enumLabel(t, COPY_STATUS_LABEL_KEY, status),
          }))}
          disabled={isIssued}
          description={isIssued ? t("copies.form.issuedHint") : undefined}
        />
        <FormTextField
          form={form}
          name="purchase_date"
          type="date"
          label={t("copies.form.purchaseDate")}
        />
        <FormTextField
          form={form}
          name="purchase_price"
          label={t("copies.form.purchasePrice")}
          inputMode="decimal"
          dir="ltr"
        />
      </div>
    </>
  );
}
