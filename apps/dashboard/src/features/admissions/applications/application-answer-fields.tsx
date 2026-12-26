"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import type { ApplicationFormValues } from "@/services/modules/admissions/applications/application-form.schema";
import {
  FORM_ANSWER_FALSE,
  FORM_ANSWER_TRUE,
  TEXT_ANSWER_MAX,
  TEXTAREA_ANSWER_MAX,
  type FormSchemaField,
} from "@/services/shared/admissions-form";

/** The select item standing for a blank answer; no option of a campaign's is likely to match. */
export const NO_ANSWER_OPTION = "__no_answer__";

export interface ApplicationAnswerFieldsProps {
  form: UseFormReturn<ApplicationFormValues>;
  fields: readonly FormSchemaField[];
  /** The answers saved, to keep one the campaign no longer offers in its list. */
  stored?: ApplicationFormValues["form_data"];
  isDraft: boolean;
}

/** The campaign's own questions, one input each by its type. */
export function ApplicationAnswerFields({
  form,
  fields,
  stored,
  isDraft,
}: ApplicationAnswerFieldsProps) {
  const t = useTranslations("admissions.applications");
  if (fields.length === 0) return null;

  return (
    <fieldset className="space-y-4">
      <legend className="mb-4 text-sm font-semibold">{t("form.answers")}</legend>
      {fields.map((field) => (
        <AnswerField
          key={field.key}
          form={form}
          field={field}
          stored={stored?.[field.key] ?? ""}
          hint={field.required && isDraft ? t("form.neededBeforeSubmit") : undefined}
        />
      ))}
    </fieldset>
  );
}

function AnswerField({
  form,
  field,
  stored,
  hint,
}: {
  form: UseFormReturn<ApplicationFormValues>;
  field: FormSchemaField;
  stored: string;
  hint?: string;
}) {
  const t = useTranslations("admissions.applications.form");
  const name = `form_data.${field.key}` as const;
  const shared = { form, name, label: field.label, description: hint };
  const blank = {
    placeholder: t("notAnswered"),
    emptyOption: { value: NO_ANSWER_OPTION, label: t("notAnswered") },
  };

  switch (field.type) {
    case "text":
      return <FormTextField {...shared} maxLength={TEXT_ANSWER_MAX} dir="auto" />;
    case "date":
      return <FormTextField {...shared} type="date" />;
    case "number":
      return <FormTextField {...shared} inputMode="decimal" />;
    case "boolean":
      return (
        <FormSelectField
          {...shared}
          {...blank}
          options={[
            { id: FORM_ANSWER_TRUE, name: t("yes") },
            { id: FORM_ANSWER_FALSE, name: t("no") },
          ]}
        />
      );
    case "select": {
      const offered = field.options ?? [];
      const options = offered.map((option) => ({ id: option, name: option }));
      if (stored !== "" && !offered.includes(stored)) {
        options.unshift({ id: stored, name: t("noLongerOffered", { name: stored }) });
      }
      return <FormSelectField {...shared} {...blank} options={options} />;
    }
    case "textarea":
      return (
        <FormField
          control={form.control}
          name={name}
          render={({ field: input }) => (
            <FormItem>
              <FormLabel>{field.label}</FormLabel>
              <FormControl>
                <Textarea {...input} maxLength={TEXTAREA_ANSWER_MAX} dir="auto" />
              </FormControl>
              {hint ? <FormDescription>{hint}</FormDescription> : null}
              <FormMessage />
            </FormItem>
          )}
        />
      );
  }
}
