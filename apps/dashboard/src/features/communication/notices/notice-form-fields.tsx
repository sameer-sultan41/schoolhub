"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { AudienceFields } from "@/features/communication/audience/audience-fields";
import { NOTICE_TYPE_LABEL_KEY } from "@/features/communication/communication-labels";
import { NOTICE_TITLE_MAX, NOTICE_TYPES } from "@/services/modules/notices/notices-constant";

import type { NoticeFormValues } from "./notice-form-schema";

/**
 * The notice form's inputs. Each renders its own `FormMessage` (the audience pickers show theirs
 * as alerts), so a server error mapped onto a field shows under it. A notice has no campus.
 */
export interface NoticeFormFieldsProps {
  form: UseFormReturn<NoticeFormValues>;
  /** `school.class.view`: the class pickers' lists are read only with it (L55). */
  canReadClasses: boolean;
}

export function NoticeFormFields({ form, canReadClasses }: NoticeFormFieldsProps) {
  const t = useTranslations("communication");
  const audience = form.watch(["audience_type", "class_ids", "section_class_id", "section_ids"]);
  const { errors } = form.formState;

  return (
    <>
      <FormTextField
        form={form}
        name="title"
        label={t("notices.form.title")}
        maxLength={NOTICE_TITLE_MAX}
      />
      <FormField
        control={form.control}
        name="body"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("notices.form.body")}</FormLabel>
            <FormControl>
              <Textarea rows={6} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormSelectField
        form={form}
        name="notice_type"
        label={t("notices.form.type")}
        placeholder={t("notices.form.type")}
        options={NOTICE_TYPES.map((type) => ({ id: type, name: t(NOTICE_TYPE_LABEL_KEY[type]) }))}
      />
      <AudienceFields
        values={{
          audience_type: audience[0],
          class_ids: audience[1],
          section_class_id: audience[2],
          section_ids: audience[3],
        }}
        onChange={(patch) => {
          if (patch.audience_type !== undefined)
            form.setValue("audience_type", patch.audience_type);
          if (patch.class_ids) form.setValue("class_ids", patch.class_ids);
          if (patch.section_class_id !== undefined) {
            form.setValue("section_class_id", patch.section_class_id);
          }
          if (patch.section_ids) form.setValue("section_ids", patch.section_ids);
          form.clearErrors(["audience_type", "class_ids", "section_ids"]);
        }}
        errors={{
          audience_type: errors.audience_type?.message,
          class_ids: errors.class_ids?.message,
          section_ids: errors.section_ids?.message,
        }}
        idPrefix="notice"
        canReadClasses={canReadClasses}
      />
      <FormTextField
        form={form}
        name="valid_until"
        type="date"
        label={t("notices.form.validUntil")}
        description={t("notices.form.validUntilHint")}
      />
      <FormSwitchField
        form={form}
        name="requires_acknowledgment"
        label={t("notices.form.requiresAcknowledgment")}
        description={t("notices.form.requiresAcknowledgmentHint")}
      />
      <FormSwitchField form={form} name="show_on_website" label={t("notices.form.showOnWebsite")} />
    </>
  );
}
