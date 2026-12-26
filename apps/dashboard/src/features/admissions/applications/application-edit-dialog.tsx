"use client";

import { useCallback, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { ChangedElsewhereNotice } from "@/components/changed-elsewhere-notice";
import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useChangedElsewhere } from "@/hooks/use-changed-elsewhere";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useCampuses, useClasses } from "@/hooks/use-reference-data";
import { Services, type AdmissionCampaignRecord, type ApplicationRecord } from "@/services";
import {
  admittedClasses,
  applicationErrorFields,
  applicationToFormValues,
  buildApplicationUpdateInput,
  haveAnswersChanged,
} from "@/services/modules/admissions/applications/application-form-helper";
import {
  createApplicationFormSchema,
  type ApplicationFormValues,
} from "@/services/modules/admissions/applications/application-form.schema";
import { readFormSchemaFields } from "@/services/modules/admissions/applications/applications-helper";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApplicationAnswerFields } from "./application-answer-fields";
import { ApplicationApplicantFields } from "./application-applicant-fields";

export interface ApplicationEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  application: ApplicationRecord;
  /** None when it couldn't be read: its questions are then left as they are. */
  campaign?: AdmissionCampaignRecord;
}

/** The options, with the saved one kept in the list when it is no longer among them. */
function withSaved(
  options: readonly { id: string; name: string }[],
  savedId: string,
  savedLabel: string,
): readonly { id: string; name: string }[] {
  if (savedId === "" || options.some((option) => option.id === savedId)) return options;
  return [{ id: savedId, name: savedLabel }, ...options];
}

/**
 * Corrects or completes an application before a decision, sending only what changed. Mounted by
 * the header only while open, once the campaign's read has settled.
 */
export function ApplicationEditDialog({
  open,
  onOpenChange,
  application,
  campaign: latestCampaign,
}: ApplicationEditDialogProps) {
  const t = useTranslations("admissions.applications");
  const tCommon = useTranslations("common");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  // The questions stay as they were on opening: a later read would leave an input with no value.
  const [campaign] = useState(latestCampaign);
  const fields = useMemo(() => readFormSchemaFields(campaign?.form_schema), [campaign]);
  const [filled, setFilled] = useState(application);
  const initial = useMemo(() => applicationToFormValues(filled, fields), [filled, fields]);
  const isDraft = filled.status === "draft";
  const asksCampus = campaign !== undefined && !campaign.campus_id;

  const activeClasses = useClasses({ isActive: true });
  // Every class, inactive ones included, only to name a saved class no longer offered.
  const allClasses = useClasses();
  const activeCampuses = useCampuses({ isActive: true, enabled: asksCampus });
  const allCampuses = useCampuses({ enabled: asksCampus });

  const form = useForm<ApplicationFormValues>({
    resolver: (values, context, options) =>
      zodResolver(
        createApplicationFormSchema(messages, {
          // An application may already have no campus; only the API knows who may leave it so.
          needsCampus: false,
          fields: haveAnswersChanged(fields, values.form_data, initial.form_data) ? fields : [],
          answersRequired: !isDraft,
        }),
      )(values, context, options),
    defaultValues: initial,
  });
  const { reset } = form;
  const { isDirty } = form.formState;

  const { handleSubmit, formError, clearFormError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (submitted: ApplicationFormValues) =>
      Services.applications.updateApplication(
        application.id,
        buildApplicationUpdateInput(submitted, initial, fields),
      ),
    knownFields: applicationErrorFields(fields, { campaign: false, campus: asksCampus }),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("form.saved"));
      onOpenChange(false);
    },
    // A refusal can mean the application has moved on, so the page behind reads it again.
    onError: invalidateAdmissions,
    fallbackMessage: messages.submitFailed,
  });

  const fill = useCallback(
    (source: ApplicationRecord) => {
      reset(applicationToFormValues(source, fields));
      setFilled(source);
    },
    [reset, fields],
  );
  const isChangedElsewhere = useChangedElsewhere({
    source: application,
    filledAt: filled.updated_at,
    hasUnsavedChanges: isDirty || isPending,
    fill,
  });

  const savedLabel = (
    options: readonly { id: string; name: string }[] | undefined,
    id: string,
    isLoading: boolean,
  ) => {
    if (isLoading) return tCommon("loading");
    const name = options?.find((option) => option.id === id)?.name ?? id;
    return t("form.noLongerOffered", { name });
  };

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("form.editTitle")}
      description={t("form.editDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={!isDirty}
    >
      {isChangedElsewhere && !isPending && (
        <ChangedElsewhereNotice
          message={t("form.changedElsewhere")}
          onLoad={() => {
            fill(application);
            clearFormError();
          }}
        />
      )}
      {asksCampus && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("form.campus")}
          placeholder={activeCampuses.isPending ? tCommon("loading") : t("form.selectCampus")}
          options={withSaved(
            activeCampuses.data ?? [],
            initial.campus_id,
            savedLabel(
              allCampuses.data,
              initial.campus_id,
              activeCampuses.isPending || allCampuses.isPending,
            ),
          )}
        />
      )}
      <FormSelectField
        form={form}
        name="class_id"
        label={t("fields.class_id")}
        placeholder={t("form.selectClass")}
        options={withSaved(
          admittedClasses(campaign, activeClasses.data ?? []),
          initial.class_id,
          savedLabel(
            allClasses.data,
            initial.class_id,
            activeClasses.isPending || allClasses.isPending,
          ),
        )}
      />
      <ApplicationApplicantFields form={form} emailHint={t("form.emailHint")} />
      {campaign === undefined && (
        <Alert>
          <AlertDescription>{t("form.answersUnavailable")}</AlertDescription>
        </Alert>
      )}
      <ApplicationAnswerFields
        form={form}
        fields={fields}
        stored={initial.form_data}
        isDraft={isDraft}
      />
    </FormDialogLayout>
  );
}
