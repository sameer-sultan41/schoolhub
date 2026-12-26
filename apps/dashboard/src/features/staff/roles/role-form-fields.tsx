"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import { Alert, Button, Skeleton } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useCampuses } from "@/hooks/use-reference-data";
import { ASSIGNABLE_SCOPES } from "@/services/modules/staff-roles/staff-roles-constant";
import { defaultScope } from "@/services/modules/staff-roles/staff-roles-helper";
import type { RoleFormValues } from "@/services/modules/staff-roles/staff-roles.schema";
import { useAssignableRoles } from "./use-staff-roles";

/** The role select's item for "no role yet"; a `SelectItem` can't carry `""`. */
const NO_ROLE = "none";

export interface RoleFormFieldsProps {
  form: UseFormReturn<RoleFormValues>;
  /** `fixed` for changing a role already held: only its scope can change. */
  roleField: "required" | "optional" | "fixed";
}

/**
 * The role, what it covers, and the campus when it covers one. A role this caller may not give is
 * listed but disabled, with the reason: the server refuses it (ADR-0061).
 */
export function RoleFormFields({ form, roleField }: RoleFormFieldsProps) {
  const t = useTranslations("staff.roles");
  const tCommon = useTranslations("common");
  const roles = useAssignableRoles();
  const [roleId, scope] = useWatch({ control: form.control, name: ["role_id", "scope"] });
  const campuses = useCampuses({ enabled: scope === "campus" });

  const role = roles.data?.find((candidate) => candidate.id === roleId);
  const hasWithheld = roles.data?.some((candidate) => candidate.grantable_scopes.length === 0);

  // A failed re-read keeps the fields: the roles already read still stand.
  if (roles.isError && !roles.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <Alert variant="destructive">{t("loadError")}</Alert>
        <Button type="button" variant="outline" size="sm" onClick={() => void roles.refetch()}>
          {tCommon("retry")}
        </Button>
      </div>
    );
  }

  if (roles.isPending && roleField === "fixed") return <Skeleton className="h-10 w-full" />;

  return (
    <>
      {roleField !== "fixed" && (
        <FormSelectField
          form={form}
          name="role_id"
          label={t("fields.role")}
          placeholder={roles.isPending ? t("loading") : t("fields.selectRole")}
          disabled={roles.isPending}
          options={(roles.data ?? []).map((candidate) => ({
            id: candidate.id,
            name: candidate.name,
            disabled: candidate.grantable_scopes.length === 0,
          }))}
          emptyOption={
            roleField === "optional" ? { value: NO_ROLE, label: t("fields.noRole") } : undefined
          }
          onPick={(picked) => {
            const next = roles.data?.find((candidate) => candidate.id === picked);
            form.setValue("scope", defaultScope(next));
            form.setValue("campus_id", "");
          }}
          description={hasWithheld ? t("withheldHint") : undefined}
        />
      )}
      {role && (
        <FormSelectField
          form={form}
          name="scope"
          label={t("fields.scope")}
          placeholder={t("fields.scope")}
          options={ASSIGNABLE_SCOPES.map((option) => ({
            id: option,
            name: t(`scope.${option}`),
            disabled: !role.grantable_scopes.includes(option),
          }))}
          description={scope === "assigned" ? t("assignedHint") : undefined}
        />
      )}
      {role && scope === "campus" && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("fields.campus")}
          placeholder={t("fields.selectCampus")}
          disabled={campuses.isPending}
          options={campuses.data ?? []}
          description={campuses.isError ? t("campusesLoadError") : undefined}
        />
      )}
    </>
  );
}
