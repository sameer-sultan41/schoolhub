"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type AdmissionCampaignRecord } from "@/services";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export type CampaignLifecycleVerb = "publish" | "close";

export interface CampaignLifecycleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  verb: CampaignLifecycleVerb;
  record: AdmissionCampaignRecord;
}

/**
 * Publishes a campaign (on the website, and open if a draft) or closes it (off the website,
 * no more applications). A refusal (the campaign already ended, or was closed meanwhile) shows
 * inline with the server's reason and the dialog stays open.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open starts with
 * no stale error.
 */
export function CampaignLifecycleDialog({
  open,
  onOpenChange,
  verb,
  record,
}: CampaignLifecycleDialogProps) {
  const t = useTranslations("admissions.campaigns");
  const tCommon = useTranslations("common");
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () =>
      verb === "publish"
        ? Services.admissionCampaigns.publishCampaign(record.id)
        : Services.admissionCampaigns.closeCampaign(record.id),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t(verb === "publish" ? "published" : "closed"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${verb}.title`, { name: record.name })}
      description={t(`${verb}.description`)}
      confirmLabel={t(`${verb}.confirm`)}
      {...(verb === "close" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
