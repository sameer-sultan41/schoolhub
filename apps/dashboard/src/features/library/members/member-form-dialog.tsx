"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormStudentField } from "@/components/form-student-field";
import { FormTextField } from "@/components/form-text-field";
import { MEMBER_TYPE_LABEL_KEY } from "@/features/library/shared/circulation-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { Services } from "@/services";
import {
  MEMBER_CREATE_ERROR_FIELDS,
  MEMBER_TYPES,
} from "@/services/modules/library/members/members-constant";
import {
  buildMemberInput,
  defaultMemberFormValues,
} from "@/services/modules/library/members/members-helper";
import {
  createMemberFormSchema,
  type MemberFormValues,
} from "@/services/modules/library/members/members.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { MemberStaffField } from "./member-staff-field";

/** Opens a membership for a student or a staff member. The API gives the member number. Mounted by
 * the caller only while open, so every open is a fresh form. */
export function MemberFormDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createMemberFormSchema({
        required: tCommon("requiredField"),
        wholeNumber: (bounds) => t("settings.validation.wholeNumber", bounds),
      }),
    [t, tCommon],
  );
  const form = useForm<MemberFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultMemberFormValues(),
  });
  const memberType = useWatch({ control: form.control, name: "member_type" });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: MemberFormValues) =>
      Services.libraryMembers.createMember(buildMemberInput(values)),
    knownFields: MEMBER_CREATE_ERROR_FIELDS,
    onSuccess: (member) => {
      invalidate();
      toast.success(t("members.created", { name: member.member_name, number: member.member_no }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("members.form.createTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <FormSelectField
        form={form}
        name="member_type"
        label={t("members.form.type")}
        placeholder={t("members.form.type")}
        options={MEMBER_TYPES.map((type) => ({ id: type, name: t(MEMBER_TYPE_LABEL_KEY[type]) }))}
        onPick={() => {
          // The other type's picker unmounts and forgets its name, so its id goes too.
          form.setValue("student_id", "");
          form.setValue("user_id", "");
        }}
      />
      {memberType === "student" ? (
        <FormStudentField form={form} name="student_id" label={t("members.type.student")} />
      ) : (
        <MemberStaffField form={form} />
      )}
      <FormTextField
        form={form}
        name="max_books"
        label={t("members.form.maxBooks")}
        inputMode="numeric"
        description={t("members.form.limitHint")}
      />
      <FormTextField
        form={form}
        name="max_loan_days"
        label={t("members.form.maxLoanDays")}
        inputMode="numeric"
        description={t("members.form.limitHint")}
      />
    </FormDialogLayout>
  );
}
