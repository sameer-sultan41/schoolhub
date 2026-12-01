"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useActiveClasses } from "@/features/communication/audience/use-active-classes";
import { useAudienceNotFound } from "@/features/communication/audience/use-audience-not-found";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { Services, type AnnouncementRecord } from "@/services";
import {
  ANNOUNCEMENT_ERROR_FIELDS,
  ANNOUNCEMENT_TITLE_MAX,
  ANNOUNCEMENTS_QUERY_MODULE,
} from "@/services/modules/announcements/announcements-constant";

import {
  buildAnnouncementInput,
  createAnnouncementFormSchema,
  defaultAnnouncementFormValues,
  recordToAnnouncementFormValues,
  type AnnouncementFormValues,
} from "./announcement-form-schema";
import { AnnouncementFormFields } from "./announcement-form-fields";

export interface AnnouncementFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The draft or scheduled announcement to edit; omitted to write a new draft. */
  record?: AnnouncementRecord;
}

/**
 * Writes a new draft announcement, or edits one. A server error that names a field shows under
 * it; any other (an announcement published meanwhile, refused under `status`, or a class from
 * another school, a 404) is the form's own message.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh
 * form that starts from the record the caller holds.
 */
export function AnnouncementFormDialog({
  open,
  onOpenChange,
  record,
}: AnnouncementFormDialogProps) {
  const t = useTranslations("communication.announcements");
  const tAudience = useTranslations("communication.audience.errors");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(ANNOUNCEMENTS_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const canSetEmergency = hasPermission(user, "communication.announcement.publish");
  const describeNotFound = useAudienceNotFound();
  const { canReadClasses, activeClassIds } = useActiveClasses();

  const schema = useMemo(
    () =>
      createAnnouncementFormSchema({
        required: tCommon("requiredField"),
        titleTooLong: t("form.titleTooLong", { max: ANNOUNCEMENT_TITLE_MAX }),
        expiresInPast: t("form.expiresInPast"),
        typeRequired: tAudience("typeRequired"),
        classRequired: tAudience("classRequired"),
        sectionRequired: tAudience("sectionRequired"),
      }),
    [t, tAudience, tCommon],
  );
  const form = useForm<AnnouncementFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record
      ? recordToAnnouncementFormValues(record)
      : defaultAnnouncementFormValues(),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AnnouncementFormValues) =>
      record
        ? Services.announcements.updateAnnouncement(
            record.id,
            buildAnnouncementInput(values, { canSetEmergency, record, activeClassIds }),
          )
        : Services.announcements.createAnnouncement(
            buildAnnouncementInput(values, { canSetEmergency, activeClassIds }),
          ),
    knownFields: ANNOUNCEMENT_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: describeNotFound,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("form.editTitle") : t("form.createTitle")}
      description={t("form.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <AnnouncementFormFields
        form={form}
        canReadCampuses={canReadCampuses}
        canSetEmergency={canSetEmergency}
        canReadClasses={canReadClasses}
      />
    </FormDialogLayout>
  );
}
