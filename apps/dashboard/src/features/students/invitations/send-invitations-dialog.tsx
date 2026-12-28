"use client";

import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useOpenerFocus } from "@/hooks/use-opener-focus";
import { NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { ApiError, Services, type ReviewedGuardian } from "@/services";
import { portalInviteConflict } from "@/services/modules/students/students-helper";

export interface SendInvitationsDialogProps {
  guardians: readonly ReviewedGuardian[];
  onClose: () => void;
  onStarted: (jobId: string) => void;
  /** The button that opened this goes away with the selection it sent. */
  onStartedFocus: () => void;
}

/** The last look before the emails go. Mounted only while open: one mount is one batch, sent under
 * one key, so sending it again after a lost answer finds the first job. */
export function SendInvitationsDialog({
  guardians,
  onClose,
  onStarted,
  onStartedFocus,
}: SendInvitationsDialogProps) {
  const t = useTranslations("students.invitations.confirm");
  const tPortal = useTranslations("students.portal.errors");
  const tErrors = useTranslations("errors");
  const returnFocus = useOpenerFocus();
  const isStarted = useRef(false);
  const [batch] = useState(() => ({ guardians, key: crypto.randomUUID() }));
  const count = batch.guardians.length;
  const unseen = batch.guardians.filter((guardian) => guardian.has_other_children).length;

  const send = useMutation({
    mutationFn: () => Services.guardianInvitations.sendInvitations(batch.guardians, batch.key),
    onSuccess: ({ jobId }) => {
      isStarted.current = true;
      onStarted(jobId);
    },
  });

  function describe(error: unknown): string {
    const conflict = error instanceof ApiError ? portalInviteConflict(error.code) : null;
    return conflict
      ? tPortal(conflict)
      : resolveErrorMessage(error, tErrors, t("failed"), NON_FIELD);
  }

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title", { count })}
      description={t("description")}
      confirmLabel={t("send", { count })}
      onConfirm={() => {
        send.mutate();
      }}
      isPending={send.isPending}
      onCloseFocus={() => {
        if (isStarted.current) onStartedFocus();
        else returnFocus();
      }}
      {...(send.isError ? { error: describe(send.error) } : {})}
    >
      {unseen > 0 && (
        <p className="text-sm font-medium">{t("unseenChildren", { count: unseen })}</p>
      )}
    </ResponsiveAlertDialog>
  );
}
