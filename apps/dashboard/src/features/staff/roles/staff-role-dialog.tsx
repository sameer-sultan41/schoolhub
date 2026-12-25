"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { ApiError, Services, type StaffRole } from "@/services";
import { ROLE_FORM_FIELDS } from "@/services/modules/staff-roles/staff-roles-constant";
import {
  buildRoleScopeInput,
  emptyRoleFormValues,
  roleRefusal,
  roleToFormValues,
} from "@/services/modules/staff-roles/staff-roles-helper";
import {
  createRoleFormSchema,
  type RoleFormValues,
} from "@/services/modules/staff-roles/staff-roles.schema";
import { RoleFormFields } from "./role-form-fields";
import { useAssignableRoles, useRefreshRoles, type RoleHolder } from "./use-staff-roles";

export interface StaffRoleDialogProps {
  holder: RoleHolder;
  name: string;
  /** The address the role goes to, when it isn't the one on the staff record. */
  loginEmail: string | null;
  /** The role whose scope is changing, or `null` to give a new one. */
  held: StaffRole | null;
  onClose: () => void;
}

/** Gives a staff member a role, or changes what one they hold covers. Mounted only while open. */
export function StaffRoleDialog({ holder, name, loginEmail, held, onClose }: StaffRoleDialogProps) {
  const t = useTranslations("staff.roles");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { staffId } = holder;
  const refresh = useRefreshRoles(holder);
  const { data: assignableRoles } = useAssignableRoles();

  const schema = useMemo(() => createRoleFormSchema(tCommon("requiredField")), [tCommon]);
  const form = useForm<RoleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: held ? roleToFormValues(held) : emptyRoleFormValues(),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RoleFormValues) => {
      const input = buildRoleScopeInput(values);
      return held
        ? Services.staffRoles.changeStaffRoleScope(staffId, held.id, input)
        : Services.staffRoles.giveStaffRole(staffId, { role_id: values.role_id, ...input });
    },
    knownFields: ROLE_FORM_FIELDS,
    onSuccess: () => {
      toast.success(t(held ? "changed" : "given", { name }));
      refresh();
    },
    describeError: (error) => {
      const refusal = error instanceof ApiError ? roleRefusal(error.code) : null;
      return refusal ? tErrors(refusal) : undefined;
    },
    onError: refresh,
    close: onClose,
    networkMode: "always",
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onClose}
      nested
      holdOpenWhilePending
      title={held ? t("changeTitle", { role: held.role_name }) : t("giveTitle", { name })}
      description={loginEmail ? t("signsInAs", { email: loginEmail }) : undefined}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("saving")}
      submitDisabled={!assignableRoles}
    >
      <RoleFormFields form={form} roleField={held ? "fixed" : "required"} />
    </FormDialogLayout>
  );
}
