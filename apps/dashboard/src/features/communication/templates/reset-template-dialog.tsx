"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type TemplateOverrideRecord } from "@/services";
import { NOTIFICATION_TEMPLATES_QUERY_MODULE } from "@/services/modules/notification-templates/notification-templates-constant";

export interface ResetTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  override: TemplateOverrideRecord;
}

/**
 * Deletes the override, so the platform default applies again (`resolve.py`).
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function ResetTemplateDialog({ open, onOpenChange, override }: ResetTemplateDialogProps) {
  const t = useTranslations("communication.templates.reset");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(NOTIFICATION_TEMPLATES_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.notificationTemplates.deleteTemplateOverride(override.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description", { name: override.name })}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
