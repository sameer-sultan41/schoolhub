"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { FormPickerField } from "@/components/form-picker-field";
import { StaffAccountPicker, type PickedStaffAccount } from "@/components/staff-account-picker";
import type { MemberFormValues } from "@/services/modules/library/members/members.schema";

/** The staff member a membership is for: active staff with an account, which the API requires. */
export function MemberStaffField({ form }: { form: UseFormReturn<MemberFormValues> }) {
  const t = useTranslations("library");
  const tHr = useTranslations("hr");
  const [picked, setPicked] = useState<PickedStaffAccount | null>(null);

  return (
    <FormPickerField
      form={form}
      name="user_id"
      label={t("members.type.staff")}
      renderPicker={(onPick) => (
        <StaffAccountPicker
          value={picked}
          labels={{
            choose: tHr("approvals.reassign.choose"),
            search: tHr("approvals.reassign.search"),
            searchFailed: tHr("approvals.reassign.searchFailed"),
          }}
          onChange={(person) => {
            setPicked(person);
            onPick(person?.userId ?? "");
          }}
        />
      )}
    />
  );
}
