"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useActiveClasses } from "@/features/communication/audience/use-active-classes";
import { useAudienceNotFound } from "@/features/communication/audience/use-audience-not-found";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type NoticeRecord } from "@/services";
import {
  NOTICE_ERROR_FIELDS,
  NOTICE_TITLE_MAX,
  NOTICES_QUERY_MODULE,
} from "@/services/modules/notices/notices-constant";

import {
  buildNoticeInput,
  createNoticeFormSchema,
  defaultNoticeFormValues,
  recordToNoticeFormValues,
  type NoticeFormValues,
} from "./notice-form-schema";
import { NoticeFormFields } from "./notice-form-fields";

export interface NoticeFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The draft to edit; omitted to write a new draft. */
  record?: NoticeRecord;
}

/**
 * Writes a new draft notice, or edits one. A server error that names a field shows under it;
 * any other (a notice submitted meanwhile, refused under `status`, or a class from another
 * school, a 404) is the form's own message.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function NoticeFormDialog({ open, onOpenChange, record }: NoticeFormDialogProps) {
  const t = useTranslations("communication.notices");
  const tAudience = useTranslations("communication.audience.errors");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(NOTICES_QUERY_MODULE);
  const describeNotFound = useAudienceNotFound();
  const { canReadClasses, activeClassIds } = useActiveClasses();

  const schema = useMemo(
    () =>
      createNoticeFormSchema({
        required: tCommon("requiredField"),
        titleTooLong: t("form.titleTooLong", { max: NOTICE_TITLE_MAX }),
        validUntilPast: t("form.validUntilPast"),
        typeRequired: tAudience("typeRequired"),
        classRequired: tAudience("classRequired"),
        sectionRequired: tAudience("sectionRequired"),
      }),
    [t, tAudience, tCommon],
  );
  const form = useForm<NoticeFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToNoticeFormValues(record) : defaultNoticeFormValues(),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: NoticeFormValues) =>
      record
        ? Services.notices.updateNotice(
            record.id,
            buildNoticeInput(values, { record, activeClassIds }),
          )
        : Services.notices.createNotice(buildNoticeInput(values, { activeClassIds })),
    knownFields: NOTICE_ERROR_FIELDS,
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
      <NoticeFormFields form={form} canReadClasses={canReadClasses} />
    </FormDialogLayout>
  );
}
