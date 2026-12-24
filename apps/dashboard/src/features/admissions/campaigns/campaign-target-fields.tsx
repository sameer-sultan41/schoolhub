"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import {
  Checkbox,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Label,
} from "@schoolhub/ui";

import { useClasses } from "@/hooks/use-reference-data";
import { ADMISSION_DOCUMENT_TYPES } from "@/services/modules/admissions/application-documents/application-documents-constant";
import type { CampaignFormValues } from "@/services/modules/admissions/campaigns/campaigns.schema";
import { DOCUMENT_TYPE_LABEL_KEY } from "@/features/admissions/admissions-labels";

type ChecklistName = "target_class_ids" | "required_documents";

interface ChecklistFieldProps {
  form: UseFormReturn<CampaignFormValues>;
  name: ChecklistName;
  label: string;
  hint: string;
  options: readonly { id: string; name: string }[];
  emptyText?: string;
  /** The label of a saved value the options no longer list. */
  unlistedName?: (id: string) => string;
}

/** A list field as one checkbox per option, each named by its own label. */
function ChecklistField({
  form,
  name,
  label,
  hint,
  options,
  emptyText,
  unlistedName,
}: ChecklistFieldProps) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => {
        const values = field.value as string[];
        // A saved id the options no longer list (a class deactivated since) stays shown,
        // ticked, so it can be unticked; `unlistedName` names it.
        const known = new Set(options.map((option) => option.id));
        const shown = [
          ...options,
          ...values
            .filter((value) => !known.has(value))
            .map((value) => ({ id: value, name: unlistedName?.(value) ?? value })),
        ];
        return (
          <FormItem>
            <FormLabel>{label}</FormLabel>
            <FormDescription>{hint}</FormDescription>
            {shown.length === 0 && emptyText ? (
              <p className="text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {shown.map((option) => (
                  <li key={option.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`campaign-${name}-${option.id}`}
                      checked={values.includes(option.id)}
                      onCheckedChange={(checked) => {
                        field.onChange(
                          checked === true
                            ? [...values, option.id]
                            : values.filter((value) => value !== option.id),
                        );
                      }}
                    />
                    <Label htmlFor={`campaign-${name}-${option.id}`} className="font-normal">
                      {option.name}
                    </Label>
                  </li>
                ))}
              </ul>
            )}
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}

/** The classes a campaign admits and the documents applicants upload. */
export function CampaignTargetFields({ form }: { form: UseFormReturn<CampaignFormValues> }) {
  const t = useTranslations("admissions");
  const classesQuery = useClasses({ isActive: true });
  // Every class, inactive ones included, only to name a saved class no longer offered.
  const allClassesQuery = useClasses();
  const classNames = useMemo(
    () => new Map((allClassesQuery.data ?? []).map((item) => [item.id, item.name])),
    [allClassesQuery.data],
  );
  const documentOptions = ADMISSION_DOCUMENT_TYPES.map((value) => ({
    id: value,
    name: t(DOCUMENT_TYPE_LABEL_KEY[value]),
  }));

  return (
    <>
      <ChecklistField
        form={form}
        name="target_class_ids"
        label={t("campaigns.form.targetClasses")}
        hint={t("campaigns.form.targetClassesHint")}
        options={classesQuery.data ?? []}
        emptyText={t("campaigns.form.noClasses")}
        unlistedName={(id) =>
          allClassesQuery.isPending
            ? t("campaigns.form.classLoading")
            : t("campaigns.form.inactiveClass", { name: classNames.get(id) ?? id })
        }
      />
      <ChecklistField
        form={form}
        name="required_documents"
        label={t("campaigns.form.requiredDocuments")}
        hint={t("campaigns.form.requiredDocumentsHint")}
        options={documentOptions}
      />
    </>
  );
}
