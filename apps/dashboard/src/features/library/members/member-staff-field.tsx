"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { FormPickerField } from "@/components/form-picker-field";
import { AssigneePicker, type PickedAssignee } from "@/features/hr/approvals/assignee-picker";
import type { MemberFormValues } from "@/services/modules/library/members/members.schema";

const NO_EXCLUSIONS: readonly string[] = [];

/** The staff member a membership is for: active staff with an account, which the API requires. */
export function MemberStaffField({ form }: { form: UseFormReturn<MemberFormValues> }) {
  const t = useTranslations("library");
  const [picked, setPicked] = useState<PickedAssignee | null>(null);

  return (
    <FormPickerField
      form={form}
      name="user_id"
      label={t("members.type.staff")}
      renderPicker={(onPick) => (
        <AssigneePicker
          value={picked}
          excludeUserIds={NO_EXCLUSIONS}
          onChange={(person) => {
            setPicked(person);
            onPick(person?.userId ?? "");
          }}
        />
      )}
    />
  );
}
