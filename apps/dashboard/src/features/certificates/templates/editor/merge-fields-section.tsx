"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Label } from "@schoolhub/ui";
import { Plus, Trash2 } from "lucide-react";
import { useFieldArray, useWatch } from "react-hook-form";

import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { CERTIFICATE_TEMPLATE_LIMITS } from "@/services/modules/certificates/certificates-constant";
import {
  isManualField,
  manualFieldKey,
  placeholderFor,
} from "@/services/modules/certificates/certificates-helper";
import { SectionError } from "./section-error";
import type { TemplateForm, TemplateSectionProps } from "./template-form";

const NEW_FIELD_INPUT_ID = "new-manual-field";

/** The fields the template declares: record fields filled from the school's data, and manual
 * fields a person fills in for each certificate. */
export function MergeFieldsSection({ form, editable }: TemplateSectionProps) {
  const t = useTranslations("certificates.templates");
  const [subject, declared] = useWatch({
    control: form.control,
    name: ["subject_type", "merge_fields"],
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "merge_fields" });

  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-medium">{t("sections.mergeFields")}</legend>
      <p className="text-sm text-muted-foreground">{t("mergeFields.hint")}</p>
      {fields.length === 0 && <p className="text-sm">{t("mergeFields.empty")}</p>}
      <ul className="space-y-3">
        {fields.map((field, index) => {
          const isManual = isManualField(field.key);
          const label = declared[index]?.label ?? "";
          return (
            <li key={field.id} className="space-y-3 rounded-md border border-border p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {!isManual && <p className="text-sm font-medium">{field.label}</p>}
                  <p dir="ltr" className="text-xs break-all text-muted-foreground rtl:text-end">
                    {placeholderFor(field.key)}
                  </p>
                </div>
                {editable && (
                  <Button
                    type="button"
                    variant="ghost"
                    mode="icon"
                    size="sm"
                    aria-label={t("mergeFields.remove", { label: label || field.key })}
                    onClick={() => {
                      remove(index);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </div>
              {isManual && (
                <FormTextField
                  form={form}
                  name={`merge_fields.${index}.label`}
                  label={t("mergeFields.label")}
                  maxLength={CERTIFICATE_TEMPLATE_LIMITS.label}
                />
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormSwitchField
                  form={form}
                  name={`merge_fields.${index}.required`}
                  label={t("mergeFields.required")}
                />
                {isManual && subject === "student" && (
                  <FormSwitchField
                    form={form}
                    name={`merge_fields.${index}.requester_may_fill`}
                    label={t("mergeFields.requesterMayFill")}
                    description={t("mergeFields.requesterMayFillHint")}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <SectionError form={form} name="merge_fields" />
      {editable && (
        <AddManualField
          form={form}
          isFull={fields.length >= CERTIFICATE_TEMPLATE_LIMITS.mergeFields}
          onAdd={(key, label) => {
            append(
              { key, label, required: true, requester_may_fill: false },
              { shouldFocus: false },
            );
          }}
        />
      )}
    </fieldset>
  );
}

function AddManualField({
  form,
  isFull,
  onAdd,
}: {
  form: TemplateForm;
  isFull: boolean;
  onAdd: (key: string, label: string) => void;
}) {
  const t = useTranslations("certificates.templates.mergeFields");
  const [label, setLabel] = useState("");
  const trimmed = label.trim();

  function add() {
    if (trimmed === "" || isFull) return;
    const taken = form.getValues("merge_fields").map((field) => field.key);
    onAdd(manualFieldKey(trimmed, taken), trimmed);
    setLabel("");
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={NEW_FIELD_INPUT_ID}>{t("newLabel")}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={NEW_FIELD_INPUT_ID}
          className="min-w-0 flex-1"
          value={label}
          maxLength={CERTIFICATE_TEMPLATE_LIMITS.label}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // Enter here adds the field; it must not save the whole template.
            event.preventDefault();
            add();
          }}
        />
        <Button type="button" variant="outline" disabled={trimmed === "" || isFull} onClick={add}>
          <Plus aria-hidden="true" />
          {t("add")}
        </Button>
      </div>
      {isFull && (
        <p className="text-sm text-muted-foreground">
          {t("full", { max: CERTIFICATE_TEMPLATE_LIMITS.mergeFields })}
        </p>
      )}
    </div>
  );
}
