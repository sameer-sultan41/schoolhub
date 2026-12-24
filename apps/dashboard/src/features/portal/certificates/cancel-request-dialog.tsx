"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { Services, type MyCertificate } from "@/services";
import { useInvalidateChildCertificates } from "./use-child-certificates";

export interface CancelRequestDialogProps {
  certificate: MyCertificate;
  onClose: () => void;
}

/** Withdraws a request the office has not sent for approval; a refusal shows here and reloads the
 * list behind. Mounted only while a request is picked. */
export function CancelRequestDialog({ certificate, onClose }: CancelRequestDialogProps) {
  const t = useTranslations("portal.certificates.cancel");
  const invalidate = useInvalidateChildCertificates();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.myCertificates.cancelMyCertificate(certificate.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onClose();
    },
    onRefused: invalidate,
    fallbackMessage: t("failed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description", { name: certificate.template_name })}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
