"use client";

import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { Services, type CertificateTemplate } from "@/services";

interface DeactivateDialogProps {
  template: CertificateTemplate;
  onClose: () => void;
  onDeactivated: (deactivated: CertificateTemplate, message: string) => void;
}

/** Confirms taking a version out of use; the version stays on record. Mounted only while open. */
export function DeactivateDialog({ template, onClose, onDeactivated }: DeactivateDialogProps) {
  const t = useTranslations("certificates.templates.deactivate");
  const tCommon = useTranslations("common");
  const values = { name: template.name, version: template.version };
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.certificates.deactivateTemplate(template.id),
    onSuccess: () => {
      onClose();
      onDeactivated({ ...template, status: "deactivated" }, t("done", values));
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title", values)}
      description={t(template.status === "draft" ? "descriptionDraft" : "descriptionActive")}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
