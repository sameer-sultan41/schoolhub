"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type AdmissionCampaignRecord } from "@/services";
import {
  buildCampaignInput,
  buildCampaignUpdateInput,
  campaignErrorFields,
  defaultCampaignFormValues,
  hasDirty,
  recordToCampaignFormValues,
} from "@/services/modules/admissions/campaigns/campaigns-helper";
import {
  createCampaignFormSchema,
  type CampaignFormValues,
} from "@/services/modules/admissions/campaigns/campaigns.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import {
  FORM_FIELD_LABEL_MAX,
  FORM_FIELD_OPTION_MAX,
  FORM_FIELD_OPTIONS_MAX,
  FORM_SCHEMA_MAX_FIELDS,
} from "@/services/shared/admissions-form";
import { CampaignDetailsFields } from "./campaign-details-fields";
import { CampaignFormBuilder } from "./campaign-form-builder";
import { CampaignTargetFields } from "./campaign-target-fields";

export interface CampaignFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The campaign to edit; omitted to add one. */
  record?: AdmissionCampaignRecord;
}

/**
 * Adds a campaign (a draft), or edits a draft or open one: its details, the classes and
 * documents it asks for, and the application form's extra fields. A server error naming a
 * field, a builder row's input included, shows under it; any other is the form's message.
 *
 * An edit sends only the fields changed, so a saved value the API would now refuse (a class
 * deactivated since) does not block an unrelated change.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh
 * form. An edit starts from the row the table holds, so no prefill lands after mount.
 */
export function CampaignFormDialog({ open, onOpenChange, record }: CampaignFormDialogProps) {
  const t = useTranslations("admissions.campaigns");
  const tCommon = useTranslations("common");
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createCampaignFormSchema({
        required: tCommon("requiredField"),
        endBeforeStart: t("form.errors.endBeforeStart"),
        seatsInvalid: t("form.errors.seatsInvalid"),
        amountInvalid: t("form.errors.amountInvalid"),
        keyInvalid: t("form.errors.keyInvalid"),
        keyDuplicate: t("form.errors.keyDuplicate"),
        labelTooLong: t("form.errors.labelTooLong", { max: FORM_FIELD_LABEL_MAX }),
        optionsRequired: t("form.errors.optionsRequired"),
        tooManyOptions: t("form.errors.tooManyOptions", { max: FORM_FIELD_OPTIONS_MAX }),
        optionTooLong: t("form.errors.optionTooLong", { max: FORM_FIELD_OPTION_MAX }),
        duplicateOption: t("form.errors.duplicateOption"),
        tooManyFields: t("form.errors.tooManyFields", { max: FORM_SCHEMA_MAX_FIELDS }),
        formTooLarge: t("form.errors.formTooLarge"),
      }),
    [t, tCommon],
  );
  const form = useForm<CampaignFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToCampaignFormValues(record) : defaultCampaignFormValues(),
  });
  // Read during render: `formState` is a proxy that tracks only what is read (react-hook-form).
  const { dirtyFields } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CampaignFormValues) =>
      record
        ? Services.admissionCampaigns.updateCampaign(
            record.id,
            buildCampaignUpdateInput(values, dirtyFields),
          )
        : Services.admissionCampaigns.createCampaign(buildCampaignInput(values)),
    // Read at error time: the builder's rows can change between submit and the response.
    knownFields: () => campaignErrorFields(form.getValues("form_schema.fields").length),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("form.editTitle") : t("form.createTitle")}
      description={t("form.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && !hasDirty(dirtyFields)}
    >
      <CampaignDetailsFields form={form} />
      <CampaignTargetFields form={form} />
      <CampaignFormBuilder form={form} />
    </FormDialogLayout>
  );
}
