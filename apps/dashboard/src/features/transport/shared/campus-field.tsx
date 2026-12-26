"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useCampuses } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { useCampusOptions } from "./use-campus-options";
import { withCurrentOption } from "./with-current-option";

export interface CampusFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** A string field: the campus id, or `""` for a record every campus shares. */
  name: Path<TFieldValues>;
  /** The record's campus as saved: still offered once that campus is inactive. */
  savedCampusId?: string | null;
}

/** Which campus a vehicle or route belongs to: an active one, the one it has, or all of them. */
export function CampusField<TFieldValues extends FieldValues>({
  form,
  name,
  savedCampusId,
}: CampusFieldProps<TFieldValues>) {
  const t = useTranslations("transport.fields");
  const tErrors = useTranslations("errors");
  const active = useCampuses({ isActive: true });
  const { campusName } = useCampusOptions();

  return (
    <div className="space-y-2">
      <FormSelectField
        form={form}
        name={name}
        label={t("campus")}
        placeholder={t("campus")}
        options={withCurrentOption(active.data ?? [], savedCampusId, campusName(savedCampusId))}
        emptyOption={{ value: FILTER_ALL, label: t("allCampuses") }}
        description={t("campusHint")}
      />
      {active.isError && (
        <Alert variant="destructive" appearance="light">
          {resolveErrorMessage(active.error, tErrors, t("campusesLoadError"))}
        </Alert>
      )}
    </div>
  );
}
