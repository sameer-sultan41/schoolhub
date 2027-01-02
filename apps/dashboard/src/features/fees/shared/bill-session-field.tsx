"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, Path, PathValue, UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { FormSelectField } from "@/components/form-select-field";

/** The session to bill: the current one unless another is picked. A closed one is offered too, for
 * a student who left owing for it. */
export function BillSessionField<TFieldValues extends FieldValues>({
  form,
  name,
  onPick,
}: {
  form: UseFormReturn<TFieldValues>;
  /** A string field: the picked session's id. */
  name: Path<TFieldValues>;
  /** Runs after a session is picked, for a field that depends on it. */
  onPick?: () => void;
}) {
  const t = useTranslations("fees.charges.bill");
  const { sessions, session, isError } = useAcademicSession("");
  const currentId = session?.id ?? "";

  // The sessions can arrive after the form has opened.
  useEffect(() => {
    const picked: unknown = form.getValues(name);
    if (currentId !== "" && picked === "") {
      form.setValue(name, currentId as PathValue<TFieldValues, Path<TFieldValues>>);
    }
  }, [currentId, form, name]);

  return (
    <>
      {isError && (
        <Alert variant="destructive" appearance="light">
          {t("sessionsLoadError")}
        </Alert>
      )}
      <FormSelectField
        form={form}
        name={name}
        label={t("session")}
        placeholder={t("chooseSession")}
        options={sessions ?? []}
        disabled={!sessions}
        onPick={onPick}
      />
    </>
  );
}
