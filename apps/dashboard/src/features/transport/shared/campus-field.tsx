"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FILTER_ALL } from "@/lib/constants";
import { useCampusOptions } from "./use-campus-options";

export interface CampusFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** A string field: the campus id, or `""` for a record every campus shares. */
  name: Path<TFieldValues>;
}

/** Which campus a vehicle or route belongs to, or all of them. */
export function CampusField<TFieldValues extends FieldValues>({
  form,
  name,
}: CampusFieldProps<TFieldValues>) {
  const t = useTranslations("transport.fields");
  const { options } = useCampusOptions();

  return (
    <FormSelectField
      form={form}
      name={name}
      label={t("campus")}
      placeholder={t("campus")}
      options={options}
      emptyOption={{ value: FILTER_ALL, label: t("allCampuses") }}
      description={t("campusHint")}
    />
  );
}
