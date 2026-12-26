"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { Services } from "@/services";
import { ROLE_FORM_FIELDS } from "@/services/modules/staff-roles/staff-roles-constant";
import {
  buildRoleScopeInput,
  emptyRoleFormValues,
} from "@/services/modules/staff-roles/staff-roles-helper";
import {
  createRoleFormSchema,
  type RoleFormValues,
} from "@/services/modules/staff-roles/staff-roles.schema";
import { RoleFormFields } from "./role-form-fields";
import { useAssignableRoles } from "./use-staff-roles";

export interface InviteStaffDialogProps {
  staffId: string;
  name: string;
  onInvited: () => void;
  onClose: () => void;
  /** The invite's own wording for a refusal, or `undefined` for the usual one. */
  describeError: (error: unknown) => string | undefined;
}

/**
 * A first invitation, with the role the person starts with. The role can wait, since someone who
 * may invite staff may still lack the right to give that role. Mounted only while open.
 */
export function InviteStaffDialog({
  staffId,
  name,
  onInvited,
  onClose,
  describeError,
}: InviteStaffDialogProps) {
  const t = useTranslations("staff.invite");
  const tCommon = useTranslations("common");

  // Until the roles are read, sending would invite someone with no role by accident.
  const { data: assignableRoles } = useAssignableRoles();

  const schema = useMemo(
    () => createRoleFormSchema(tCommon("requiredField"), { isRoleOptional: true }),
    [tCommon],
  );
  const form = useForm<RoleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: emptyRoleFormValues(),
  });
  const idempotencyKey = useIdempotencyKey(form);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RoleFormValues) =>
      Services.staff.inviteStaff(
        staffId,
        idempotencyKey.current(),
        values.role_id ? [{ role_id: values.role_id, ...buildRoleScopeInput(values) }] : [],
      ),
    knownFields: ROLE_FORM_FIELDS,
    describeError,
    onSuccess: onInvited,
    close: onClose,
    networkMode: "always",
    fallbackMessage: t("failed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onClose}
      nested
      holdOpenWhilePending
      title={t("title", { name })}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("sending")}
      submitLabel={t("send")}
      submitDisabled={!assignableRoles}
    >
      <RoleFormFields form={form} roleField="optional" />
    </FormDialogLayout>
  );
}
