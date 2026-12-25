"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { FormSelectField } from "@/components/form-select-field";
import type { BillChargesFormValues } from "@/services/modules/student-charges/student-charges.schema";

/** The session to bill: the current one unless another is picked. A closed one is offered too, for
 * a student who left owing for it. */
export function BillSessionField({ form }: { form: UseFormReturn<BillChargesFormValues> }) {
  const t = useTranslations("fees.charges.bill");
  const { sessions, session, isError } = useAcademicSession("");
  const currentId = session?.id ?? "";

  // The sessions can arrive after the form has opened.
  useEffect(() => {
    if (currentId !== "" && form.getValues("academic_session") === "") {
      form.setValue("academic_session", currentId);
    }
  }, [currentId, form]);

  return (
    <>
      {isError && (
        <Alert variant="destructive" appearance="light">
          {t("sessionsLoadError")}
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="academic_session"
        label={t("session")}
        placeholder={t("chooseSession")}
        options={sessions ?? []}
        disabled={!sessions}
      />
    </>
  );
}
