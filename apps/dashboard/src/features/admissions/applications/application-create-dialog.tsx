"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { Paths } from "@/config/paths";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useCampuses, useClasses } from "@/hooks/use-reference-data";
import { useSchoolToday } from "@/hooks/use-school-today";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  admittedClasses,
  applicationErrorFields,
  blankAnswers,
  blankApplicationValues,
  buildApplicationInput,
  campaignsTakingApplications,
} from "@/services/modules/admissions/applications/application-form-helper";
import {
  createApplicationFormSchema,
  type ApplicationFormValues,
} from "@/services/modules/admissions/applications/application-form.schema";
import { readFormSchemaFields } from "@/services/modules/admissions/applications/applications-helper";
import {
  CAMPAIGNS_RESOURCE,
  OPEN_CAMPAIGNS_QUERY,
} from "@/services/modules/admissions/campaigns/campaigns-constant";
import { isSchoolWide } from "@/services/modules/admissions/campaigns/campaigns-helper";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApplicationAnswerFields } from "./application-answer-fields";
import { ApplicationApplicantFields } from "./application-applicant-fields";

export interface ApplicationCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Enters an application at the front desk as a draft, then opens it. The campaign is one taking
 * applications today; it decides the classes, whether a campus is asked for, and the questions.
 * Mounted by the toolbar only while open.
 */
export function ApplicationCreateDialog({ open, onOpenChange }: ApplicationCreateDialogProps) {
  const t = useTranslations("admissions.applications");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const today = useSchoolToday();

  const campaignsQuery = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, CAMPAIGNS_RESOURCE, OPEN_CAMPAIGNS_QUERY),
    queryFn: () => Services.admissionCampaigns.fetchCampaignPage(OPEN_CAMPAIGNS_QUERY),
  });
  const campaigns = useMemo(
    () => campaignsTakingApplications(campaignsQuery.data?.items ?? [], today),
    [campaignsQuery.data, today],
  );
  const campusesQuery = useCampuses({ isActive: true });
  const classesQuery = useClasses({ isActive: true });

  const findCampaign = (id: string) => campaigns.find((item) => item.id === id);
  const questionsOf = (id: string) => readFormSchemaFields(findCampaign(id)?.form_schema);

  // The campaign decides the rules, so the schema is rebuilt per submit from the one then chosen.
  const form = useForm<ApplicationFormValues>({
    resolver: (values, context, options) =>
      zodResolver(
        createApplicationFormSchema(messages, {
          needsCampus: isSchoolWide(campaigns, values.admission_campaign_id),
          fields: questionsOf(values.admission_campaign_id),
          answersRequired: false,
        }),
      )(values, context, options),
    defaultValues: blankApplicationValues(),
  });
  const campaignId = useWatch({ control: form.control, name: "admission_campaign_id" });
  const campaign = findCampaign(campaignId);
  const fields = questionsOf(campaignId);
  const needsCampus = isSchoolWide(campaigns, campaignId);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ApplicationFormValues) =>
      Services.applications.createApplication(
        buildApplicationInput(
          { ...values, campus_id: needsCampus ? values.campus_id : "" },
          questionsOf(values.admission_campaign_id),
        ),
      ),
    knownFields: applicationErrorFields(fields, { campaign: true, campus: needsCampus }),
    onSuccess: (application) => {
      invalidateAdmissions();
      toast.success(t("form.created", { number: application.application_no }));
      onOpenChange(false);
      router.push(Paths.ADMISSIONS_APPLICATION(application.id));
    },
    fallbackMessage: messages.submitFailed,
  });

  function onCampaignPick(id: string) {
    form.setValue("form_data", blankAnswers(questionsOf(id)));
    form.setValue("class_id", "");
    form.setValue("campus_id", "");
    form.clearErrors();
  }

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("form.newTitle")}
      description={t("form.createDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("form.create")}
      submittingLabel={tCommon("saving")}
      submitDisabled={campaignsQuery.data === undefined}
    >
      {campaignsQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription>{t("form.campaignsFailed")}</AlertDescription>
        </Alert>
      )}
      <FormSelectField
        form={form}
        name="admission_campaign_id"
        label={t("form.campaign")}
        placeholder={
          campaignsQuery.isPending
            ? tCommon("loading")
            : campaignsQuery.isSuccess && campaigns.length === 0
              ? t("form.noCampaigns")
              : t("form.selectCampaign")
        }
        options={campaigns}
        onPick={onCampaignPick}
      />
      {needsCampus && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("form.campus")}
          placeholder={campusesQuery.isPending ? tCommon("loading") : t("form.selectCampus")}
          description={t("form.campusHint")}
          options={campusesQuery.data ?? []}
        />
      )}
      <FormSelectField
        form={form}
        name="class_id"
        label={t("fields.class_id")}
        placeholder={
          !campaign
            ? t("form.campaignFirst")
            : classesQuery.isPending
              ? tCommon("loading")
              : t("form.selectClass")
        }
        options={admittedClasses(campaign, classesQuery.data ?? [])}
        disabled={!campaign}
      />
      <ApplicationApplicantFields form={form} />
      <ApplicationAnswerFields form={form} fields={fields} isDraft />
    </FormDialogLayout>
  );
}
