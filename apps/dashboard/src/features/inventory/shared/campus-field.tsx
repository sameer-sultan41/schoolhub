"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { LookupGate } from "./lookup-gate";

export interface CampusFieldProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  name: Path<TValues>;
  onPick?: () => void;
}

/** A form's active-campus select, or a sentence for a viewer who may not read campuses. */
export function CampusField<TValues extends FieldValues>({
  form,
  name,
  onPick,
}: CampusFieldProps<TValues>) {
  const t = useTranslations("inventory.assets");
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "school.campus.view");
  const campuses = useCampuses({ isActive: true, enabled: canRead });

  return (
    <LookupGate
      label={t("form.campus")}
      canRead={canRead}
      noAccess={t("lookups.campus.noAccess")}
      loadError={t("lookups.campus.loadError")}
      query={campuses}
    >
      <FormSelectField
        form={form}
        name={name}
        label={t("form.campus")}
        placeholder={t("form.chooseCampus")}
        options={campuses.data ?? []}
        onPick={onPick}
      />
    </LookupGate>
  );
}
