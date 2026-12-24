"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { Paths } from "@/config/paths";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useCampuses, useClasses } from "@/hooks/use-reference-data";
import { queryKeys } from "@/lib/query-client";
import { Services, type AdmissionCampaignRecord, type LeadRecord } from "@/services";
import {
  CAMPAIGNS_RESOURCE,
  OPEN_CAMPAIGNS_QUERY,
} from "@/services/modules/admissions/campaigns/campaigns-constant";
import { LEAD_CONVERT_ERROR_FIELDS } from "@/services/modules/admissions/leads/leads-constant";
import { buildConvertLeadInput } from "@/services/modules/admissions/leads/leads-helper";
import {
  createConvertLeadSchema,
  type ConvertLeadValues,
} from "@/services/modules/admissions/leads/leads.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface ConvertLeadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: LeadRecord;
}

/** A campaign with no campus of its own, which leaves the application's campus to pick. */
function isSchoolWide(campaigns: readonly AdmissionCampaignRecord[], id: string): boolean {
  const campaign = campaigns.find((item) => item.id === id);
  return campaign !== undefined && !campaign.campus_id;
}

/**
 * Starts a draft application from a lead (`:convert`) and opens it. The campaign is picked from
 * the open ones; a school-wide campaign also asks for the application's campus, since the draft
 * needs one. The class and date of birth are asked for only when the lead lacks them. The API
 * checks the campus against the caller's reach and answers 400 on that field, shown under it.
 * Mounted by the table only while open.
 */
export function ConvertLeadDialog({ open, onOpenChange, record }: ConvertLeadDialogProps) {
  const t = useTranslations("admissions.leads");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const needsClass = !record.class_id;
  const needsDob = !record.student_dob;

  const campaignsQuery = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, CAMPAIGNS_RESOURCE, OPEN_CAMPAIGNS_QUERY),
    queryFn: () => Services.admissionCampaigns.fetchCampaignPage(OPEN_CAMPAIGNS_QUERY),
  });
  const campaigns = useMemo(() => campaignsQuery.data?.items ?? [], [campaignsQuery.data]);
  const campusesQuery = useCampuses({ isActive: true });
  const classesQuery = useClasses({ isActive: true, enabled: needsClass });

  // A school-wide campaign leaves the campus to pick, so the schema is rebuilt per submit from
  // the campaign then chosen.
  const form = useForm<ConvertLeadValues>({
    resolver: (values, context, options) =>
      zodResolver(
        createConvertLeadSchema(messages, {
          classId: needsClass,
          applicantDob: needsDob,
          needsCampus: isSchoolWide(campaigns, values.admission_campaign_id),
        }),
      )(values, context, options),
    defaultValues: { admission_campaign_id: "", campus_id: "", class_id: "", applicant_dob: "" },
  });
  const campaignId = useWatch({ control: form.control, name: "admission_campaign_id" });
  // A campaign tied to a campus decides it; only a school-wide one leaves it to pick.
  const needsCampus = isSchoolWide(campaigns, campaignId);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ConvertLeadValues) =>
      Services.leads.convertLead(
        record.id,
        buildConvertLeadInput({ ...values, campus_id: needsCampus ? values.campus_id : "" }),
      ),
    knownFields: LEAD_CONVERT_ERROR_FIELDS,
    onSuccess: (application) => {
      invalidateAdmissions();
      toast.success(t("convert.converted", { number: application.application_no }));
      onOpenChange(false);
      router.push(Paths.ADMISSIONS_APPLICATION(application.id));
    },
    fallbackMessage: messages.submitFailed,
  });

  const campaignOptions = useMemo(
    () => campaigns.map((item) => ({ id: item.id, name: item.name })),
    [campaigns],
  );

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("convert.title", { name: record.student_name })}
      description={t("convert.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("convert.confirm")}
      submittingLabel={t("convert.submitting")}
    >
      <FormSelectField
        form={form}
        name="admission_campaign_id"
        label={t("convert.campaign")}
        placeholder={
          campaignsQuery.isPending
            ? tCommon("loading")
            : campaigns.length === 0
              ? t("convert.noCampaigns")
              : t("convert.selectCampaign")
        }
        options={campaignOptions}
      />
      {needsCampus && (
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("convert.campus")}
          placeholder={campusesQuery.isPending ? tCommon("loading") : t("convert.selectCampus")}
          description={t("convert.campusHint")}
          options={campusesQuery.data ?? []}
        />
      )}
      {needsClass && (
        <FormSelectField
          form={form}
          name="class_id"
          label={t("convert.class")}
          placeholder={classesQuery.isPending ? tCommon("loading") : t("convert.selectClass")}
          options={classesQuery.data ?? []}
        />
      )}
      {needsDob && (
        <FormTextField
          form={form}
          name="applicant_dob"
          type="date"
          label={t("convert.applicantDob")}
        />
      )}
    </FormDialogLayout>
  );
}
