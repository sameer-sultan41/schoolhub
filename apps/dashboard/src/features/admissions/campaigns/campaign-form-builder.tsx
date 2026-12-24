"use client";

import { useTranslations } from "next-intl";
import { useFieldArray, useWatch, type UseFormReturn } from "react-hook-form";
import {
  Button,
  Checkbox,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@schoolhub/ui";
import { Plus, Trash2 } from "lucide-react";

import { emptyFormField } from "@/services/modules/admissions/campaigns/campaigns-helper";
import type { CampaignFormValues } from "@/services/modules/admissions/campaigns/campaigns.schema";
import {
  FORM_FIELD_KEY_MAX,
  FORM_FIELD_LABEL_MAX,
  FORM_FIELD_TYPES,
  FORM_SCHEMA_MAX_FIELDS,
  SELECT_FIELD_TYPE,
} from "@/services/shared/admissions-form";
import { FORM_FIELD_TYPE_LABEL_KEY } from "@/features/admissions/admissions-labels";

type CampaignForm = UseFormReturn<CampaignFormValues>;

/** One question of the application form: key, question, type, required, and a choice list's
 * options. Each input is named with its row number, so a screen reader can tell rows apart. */
function FormFieldRow({
  form,
  index,
  onRemove,
}: {
  form: CampaignForm;
  index: number;
  onRemove: () => void;
}) {
  const t = useTranslations("admissions");
  const row = index + 1;
  const type = useWatch({ control: form.control, name: `form_schema.fields.${index}.type` });

  return (
    <li className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("campaigns.builder.row", { index: row })}</p>
        <Button
          type="button"
          variant="ghost"
          mode="icon"
          size="sm"
          aria-label={t("campaigns.builder.remove", { index: row })}
          title={t("campaigns.builder.remove", { index: row })}
          onClick={onRemove}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField
          control={form.control}
          name={`form_schema.fields.${index}.key`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("campaigns.builder.key")}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  className="font-mono"
                  maxLength={FORM_FIELD_KEY_MAX}
                  aria-label={t("campaigns.builder.keyName", { index: row })}
                />
              </FormControl>
              <FormDescription>{t("campaigns.builder.keyHint")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name={`form_schema.fields.${index}.type`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("campaigns.builder.type")}</FormLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger aria-label={t("campaigns.builder.typeName", { index: row })}>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {FORM_FIELD_TYPES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(FORM_FIELD_TYPE_LABEL_KEY[value])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <FormField
        control={form.control}
        name={`form_schema.fields.${index}.label`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("campaigns.builder.label")}</FormLabel>
            <FormControl>
              <Input
                {...field}
                maxLength={FORM_FIELD_LABEL_MAX}
                aria-label={t("campaigns.builder.labelName", { index: row })}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {type === SELECT_FIELD_TYPE && (
        <FormField
          control={form.control}
          name={`form_schema.fields.${index}.options`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("campaigns.builder.options")}</FormLabel>
              <FormControl>
                <Textarea
                  rows={3}
                  {...field}
                  aria-label={t("campaigns.builder.optionsName", { index: row })}
                />
              </FormControl>
              <FormDescription>{t("campaigns.builder.optionsHint")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
      <FormField
        control={form.control}
        name={`form_schema.fields.${index}.required`}
        render={({ field }) => (
          <FormItem className="flex items-center gap-2">
            <Checkbox
              id={`campaign-field-${index}-required`}
              checked={field.value}
              aria-label={t("campaigns.builder.requiredName", { index: row })}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
            <Label htmlFor={`campaign-field-${index}-required`} className="font-normal">
              {t("campaigns.builder.required")}
            </Label>
          </FormItem>
        )}
      />
    </li>
  );
}

/**
 * The application form's extra questions (D12): up to `FORM_SCHEMA_MAX_FIELDS` rows, each
 * checked by the campaign schema (key pattern, distinct keys, a choice list's options, the
 * byte budget). Add field is disabled at the cap; the schema refuses past it as well.
 */
export function CampaignFormBuilder({ form }: { form: CampaignForm }) {
  const t = useTranslations("admissions.campaigns.builder");
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "form_schema.fields",
  });
  const listError = form.formState.errors.form_schema?.fields;
  const listMessage = listError?.root?.message ?? listError?.message;

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("hint", { max: FORM_SCHEMA_MAX_FIELDS })}
        </p>
      </div>
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="space-y-3">
          {fields.map((item, index) => (
            <FormFieldRow
              key={item.id}
              form={form}
              index={index}
              onRemove={() => {
                remove(index);
              }}
            />
          ))}
        </ol>
      )}
      {listMessage && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {listMessage}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={fields.length >= FORM_SCHEMA_MAX_FIELDS}
        onClick={() => {
          append(emptyFormField());
        }}
      >
        <Plus aria-hidden="true" />
        {t("add")}
      </Button>
    </section>
  );
}
