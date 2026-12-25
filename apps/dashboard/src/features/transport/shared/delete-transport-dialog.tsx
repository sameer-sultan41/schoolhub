"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface DeleteTransportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  deletedMessage: string;
  remove: () => Promise<unknown>;
}

/** Confirms deleting a route, a stop or a ride. A refusal shows inline and the dialog stays open. Mounted
 * only while open. */
export function DeleteTransportDialog({
  open,
  onOpenChange,
  title,
  description,
  deletedMessage,
  remove,
}: DeleteTransportDialogProps) {
  const t = useTranslations("transport.actions");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: remove,
    onSuccess: () => {
      invalidate();
      toast.success(deletedMessage);
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    // Already gone, or in use by now: the list is out of date.
    onError: invalidate,
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      confirmLabel={t("delete")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
