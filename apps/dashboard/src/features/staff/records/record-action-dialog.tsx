"use client";

import { useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { ApiError } from "@/services";
import { useRefreshStaffRecords } from "./use-refresh-staff-records";

export interface RecordActionDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  doneMessage: string;
  isDestructive?: boolean;
  action: () => Promise<unknown>;
  onClose: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/**
 * Confirms one step on a record: verify, reject or delete. A refusal shows inline. After a 409 the
 * record is no longer the one this dialog was opened on, so it can only be closed: the list behind
 * it has reloaded.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function RecordActionDialog({
  title,
  description,
  confirmLabel,
  doneMessage,
  isDestructive = false,
  action,
  onClose,
  headingRef,
}: RecordActionDialogProps) {
  const tCommon = useTranslations("common");
  const refresh = useRefreshStaffRecords();
  const [isOutdated, setIsOutdated] = useState(false);
  // Safari does not focus a clicked button, so this may be the page body.
  const openerRef = useRef(document.activeElement);
  const isDoneRef = useRef(false);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: action,
    onSuccess: () => {
      isDoneRef.current = true;
      refresh();
      toast.success(doneMessage);
    },
    close: onClose,
    describeError: (failure) =>
      failure instanceof ApiError && failure.status === 409 ? failure.message : undefined,
    onError: (failure) => {
      if (!(failure instanceof ApiError && failure.status === 409)) return;
      setIsOutdated(true);
      refresh();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onClose}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      onConfirm={confirm}
      isPending={isPending}
      isConfirmDisabled={isOutdated}
      error={error ?? undefined}
      variant={isDestructive ? "destructive" : undefined}
      onCloseFocus={() => {
        // The button that opened this goes once the record is decided or deleted.
        const opener = openerRef.current;
        const isUsable = !isDoneRef.current && opener instanceof HTMLElement && opener.isConnected;
        (isUsable ? opener : headingRef.current)?.focus();
      }}
    />
  );
}
