"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type LibraryMemberRecord } from "@/services";
import { MEMBER_LIMIT_FIELDS } from "@/services/modules/library/members/members-constant";
import {
  buildLimitsUpdate,
  recordToLimitsFormValues,
} from "@/services/modules/library/members/members-helper";
import {
  createMemberLimitsFormSchema,
  type MemberLimitsFormValues,
} from "@/services/modules/library/members/members.schema";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface MemberDialogProps {
  member: LibraryMemberRecord;
  onOpenChange: (open: boolean) => void;
}

/** Changes how many books one member may hold and for how long. Mounted by the caller only while
 * open, so every open is a fresh form. */
export function MemberLimitsDialog({ member, onOpenChange }: MemberDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createMemberLimitsFormSchema({
        required: tCommon("requiredField"),
        wholeNumber: (bounds) => t("settings.validation.wholeNumber", bounds),
      }),
    [t, tCommon],
  );
  const form = useForm<MemberLimitsFormValues>({
    resolver: zodResolver(schema),
    defaultValues: recordToLimitsFormValues(member),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: MemberLimitsFormValues) =>
      Services.libraryMembers.updateMember(member.id, buildLimitsUpdate(values, member)),
    knownFields: MEMBER_LIMIT_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("members.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("members.form.editTitle", { name: member.member_name })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={!form.formState.isDirty}
    >
      <FormTextField
        form={form}
        name="max_books"
        label={t("members.form.maxBooks")}
        inputMode="numeric"
      />
      <FormTextField
        form={form}
        name="max_loan_days"
        label={t("members.form.maxLoanDays")}
        inputMode="numeric"
      />
    </FormDialogLayout>
  );
}
