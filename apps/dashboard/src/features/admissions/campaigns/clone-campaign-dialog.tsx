"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useAcademicSessions } from "@/hooks/use-reference-data";
import { Services, type AdmissionCampaignRecord } from "@/services";
import { CAMPAIGN_NAME_MAX } from "@/services/modules/admissions/campaigns/campaigns-constant";
import {
  createCloneCampaignFormSchema,
  type CloneCampaignFormValues,
} from "@/services/modules/admissions/campaigns/campaigns.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface CloneCampaignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: AdmissionCampaignRecord;
}

const CLONE_ERROR_FIELDS = ["academic_session_id", "name"] as const;

/**
 * Copies a campaign into another session as a draft (`:clone`); the API moves its dates into
 * that session. A blank name keeps the source's.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh
 * form.
 */
export function CloneCampaignDialog({ open, onOpenChange, record }: CloneCampaignDialogProps) {
  const t = useTranslations("admissions.campaigns");
  const tCommon = useTranslations("common");
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const sessionsQuery = useAcademicSessions();

  const schema = useMemo(() => createCloneCampaignFormSchema(tCommon("requiredField")), [tCommon]);
  const form = useForm<CloneCampaignFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { academic_session_id: "", name: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CloneCampaignFormValues) => {
      const name = values.name.trim();
      return Services.admissionCampaigns.cloneCampaign(record.id, {
        academic_session_id: values.academic_session_id,
        ...(name ? { name } : {}),
      });
    },
    knownFields: CLONE_ERROR_FIELDS,
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("cloned"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("clone.title", { name: record.name })}
      description={t("clone.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("clone.confirm")}
      submittingLabel={t("clone.submitting")}
    >
      <FormSelectField
        form={form}
        name="academic_session_id"
        label={t("clone.targetSession")}
        placeholder={sessionsQuery.isPending ? tCommon("loading") : t("form.selectSession")}
        options={sessionsQuery.data ?? []}
      />
      <FormTextField
        form={form}
        name="name"
        label={t("clone.name")}
        description={t("clone.nameHint")}
        maxLength={CAMPAIGN_NAME_MAX}
        placeholder={record.name}
      />
    </FormDialogLayout>
  );
}
