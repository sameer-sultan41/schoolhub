"use client";

import { useFormState } from "react-hook-form";

import type { TemplateForm } from "./template-form";

/** A refusal on a whole section (`merge_fields`, say), which has no single input to sit under. */
export function SectionError({
  form,
  name,
}: {
  form: TemplateForm;
  name: "merge_fields" | "signatory_config" | "header_config";
}) {
  const { errors } = useFormState({ control: form.control, name });
  const error = errors[name];
  const message = error?.message ?? error?.root?.message;
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
