"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import { StudentPicker, type PickedStudent } from "@/components/student-picker";
import { AssigneePicker, type PickedAssignee } from "@/features/hr/approvals/assignee-picker";
import type { MemberFormValues } from "@/services/modules/library/members/members.schema";

const NO_EXCLUSIONS: readonly string[] = [];

/** The student a membership is for. The form keeps the id; the name is only for the chip. */
export function MemberStudentField({ form }: { form: UseFormReturn<MemberFormValues> }) {
  const t = useTranslations("library");
  const [picked, setPicked] = useState<PickedStudent | null>(null);
  return (
    <FormField
      control={form.control}
      name="student_id"
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t("members.type.student")}</FormLabel>
          <StudentPicker
            value={picked}
            onChange={(student) => {
              setPicked(student);
              field.onChange(student?.id ?? "");
            }}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** The staff member a membership is for: active staff with an account, which the API requires. */
export function MemberStaffField({ form }: { form: UseFormReturn<MemberFormValues> }) {
  const t = useTranslations("library");
  const [picked, setPicked] = useState<PickedAssignee | null>(null);
  return (
    <FormField
      control={form.control}
      name="user_id"
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t("members.type.staff")}</FormLabel>
          <AssigneePicker
            value={picked}
            excludeUserIds={NO_EXCLUSIONS}
            onChange={(person) => {
              setPicked(person);
              field.onChange(person?.userId ?? "");
            }}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
