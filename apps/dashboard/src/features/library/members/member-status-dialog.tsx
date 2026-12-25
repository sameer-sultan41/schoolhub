"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import type { MemberDialogProps } from "./member-limits-dialog";

/** Suspends an active member, or reinstates one that is not. The server refuses to reinstate
 * someone who has left; its reason shows inline. Mounted by the caller only while open. */
export function MemberStatusDialog({ member, onOpenChange }: MemberDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const isSuspending = member.status === "active";
  const scope = isSuspending ? "members.suspend" : "members.reinstate";

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () =>
      Services.libraryMembers.updateMember(member.id, {
        status: isSuspending ? "suspended" : "active",
      }),
    onSuccess: () => {
      invalidate();
      toast.success(t(`${scope}.done`));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${scope}.title`, { name: member.member_name })}
      description={t(`${scope}.description`)}
      confirmLabel={t(`${scope}.confirm`)}
      variant={isSuspending ? "destructive" : undefined}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
