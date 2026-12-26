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
  mergeAnswers,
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

interface ChoicesQuery {
  data?: readonly { id: string; name: string }[];
  isPending: boolean;
  isSuccess: boolean;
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
  const latest = useMemo(() => applicationToFormValues(application, fields), [application, fields]);
  const isDraft = filled.status === "draft";
  const asksCampus = campaign !== undefined && !campaign.campus_id;

  const activeClasses = useClasses({ isActive: true });
  // Every class, inactive ones included, only to name a saved class no longer offered.
  const allClasses = useClasses();
  const activeCampuses = useCampuses({ isActive: true, enabled: asksCampus });
  const allCampuses = useCampuses({ enabled: asksCampus });

  const form = useForm<ApplicationFormValues>({
    resolver: (values, context, options) => {
      const answers = values.form_data;
      const hasNewAnswers = haveAnswersChanged(fields, answers, initial.form_data);
      const schema = createApplicationFormSchema(messages, {
        // An application may already have no campus; only the API knows who may leave it so.
        needsCampus: false,
        fields: hasNewAnswers ? fields : [],
        answersRequired: !isDraft,
      });
      // What is checked is what would be sent.
      const sent = hasNewAnswers
        ? mergeAnswers(fields, answers, initial.form_data, latest.form_data)
        : answers;
      return zodResolver(schema)({ ...values, form_data: sent }, context, options);
    },
    defaultValues: initial,
  });
  const { reset } = form;
  const { isDirty } = form.formState;

  const { handleSubmit, formError, clearFormError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (submitted: ApplicationFormValues) =>
      Services.applications.updateApplication(
        application.id,
        buildApplicationUpdateInput(submitted, initial, latest, fields),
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

  /** The saved choice's name, marked once the active ones are known not to hold it. */
  const savedLabel = (active: ChoicesQuery, all: ChoicesQuery, id: string) => {
    if (active.isPending || all.isPending) return tCommon("loading");
    const name = all.data?.find((option) => option.id === id)?.name ?? t("form.savedChoice");
    return active.isSuccess ? t("form.noLongerOffered", { name }) : name;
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
            savedLabel(activeCampuses, allCampuses, initial.campus_id),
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
          savedLabel(activeClasses, allClasses, initial.class_id),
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
