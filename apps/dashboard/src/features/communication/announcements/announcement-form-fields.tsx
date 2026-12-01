"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { AudienceFields } from "@/features/communication/audience/audience-fields";
import { useCampuses } from "@/hooks/use-reference-data";
import { ANNOUNCEMENT_TITLE_MAX } from "@/services/modules/announcements/announcements-constant";

import type { AnnouncementFormValues } from "./announcement-form-schema";

/** The value the campus picker holds for "All campuses" (a `SelectItem` cannot hold `""`). */
const ALL_CAMPUSES = "all";

export interface AnnouncementFormFieldsProps {
  form: UseFormReturn<AnnouncementFormValues>;
  /** `school.campus.view`: the campus picker hides itself without it (L55); the announcement
   * then goes to every campus, or keeps the one it has. */
  canReadCampuses: boolean;
  /** `communication.announcement.publish`: only a publisher sees the emergency switch. */
  canSetEmergency: boolean;
  /** `school.class.view`: the class pickers' lists are read only with it (L55). */
  canReadClasses: boolean;
}

/**
 * The announcement form's inputs. Each renders its own `FormMessage` (the audience pickers show
 * theirs as alerts), so a server error mapped onto a field shows under it. The campus picker
 * mounts once the campuses have loaded, so an edit's saved campus is never blanked.
 */
export function AnnouncementFormFields({
  form,
  canReadCampuses,
  canSetEmergency,
  canReadClasses,
}: AnnouncementFormFieldsProps) {
  const t = useTranslations("communication.announcements.form");
  const campuses = useCampuses({ enabled: canReadCampuses });
  const audience = form.watch(["audience_type", "class_ids", "section_class_id", "section_ids"]);
  const { errors } = form.formState;

  return (
    <>
      <FormTextField
        form={form}
        name="title"
        label={t("title")}
        maxLength={ANNOUNCEMENT_TITLE_MAX}
      />
      <FormField
        control={form.control}
        name="body"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("body")}</FormLabel>
            <FormControl>
              <Textarea rows={5} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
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
        idPrefix="announcement"
        canReadClasses={canReadClasses}
      />
      {canReadCampuses && !campuses.isLoading && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("campus")}
          placeholder={t("campus")}
          emptyOption={{ value: ALL_CAMPUSES, label: t("allCampuses") }}
          options={campuses.data ?? []}
          description={t("campusHint")}
        />
      )}
      <FormTextField
        form={form}
        name="expires_at"
        type="datetime-local"
        label={t("expiresAt")}
        description={t("expiresAtHint")}
      />
      <FormSwitchField form={form} name="show_on_website" label={t("showOnWebsite")} />
      {canSetEmergency && (
        <FormSwitchField
          form={form}
          name="is_emergency"
          label={t("isEmergency")}
          description={t("isEmergencyHint")}
        />
      )}
    </>
  );
}
