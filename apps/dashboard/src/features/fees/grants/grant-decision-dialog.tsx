"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { DetailFact } from "@/components/detail-fact";
import { ReasonDialog } from "@/components/reason-dialog";
import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import type { GrantDecision } from "@/features/fees/shared/grant-decision";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError } from "@/services";
import { DISCOUNT_REASON_MAX } from "@/services/modules/discounts/discounts-constant";

const REJECT_ERROR_FIELDS = ["reason"] as const;

/** A 409 means the figures on screen are old: trying again here can never work, so say what will. */
function useChangedMessage() {
  const t = useTranslations("fees");
  return (error: unknown) =>
    error instanceof ApiError && error.status === 409 ? t("grants.decision.changed") : undefined;
}

export interface GrantFact {
  label: string;
  value: ReactNode;
}

export interface GrantDecisionDialogProps {
  decision: GrantDecision;
  name: string;
  studentName: string;
  /** What is being approved: the table has no room for the reason, the head and the dates at once. */
  facts: readonly GrantFact[];
  /** The query module of the grant's own list. */
  queryModule: string;
  approve: () => Promise<unknown>;
  reject: (reason: string) => Promise<unknown>;
  onClose: () => void;
}

/**
 * Approves or rejects a discount or an award that someone else added. A refusal (it changed since
 * it was read, or another person decided it) stays in the dialog, and the list is read again.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function GrantDecisionDialog({ decision, ...props }: GrantDecisionDialogProps) {
  return decision === "approve" ? <ApproveDialog {...props} /> : <RejectDialog {...props} />;
}

type DialogProps = Omit<GrantDecisionDialogProps, "decision">;

function Facts({ facts }: Pick<DialogProps, "facts">) {
  return (
    <dl className="grid grid-cols-2 gap-3 text-start">
      {facts.map(({ label, value }) => (
        <DetailFact key={label} label={label}>
          {value}
        </DetailFact>
      ))}
    </dl>
  );
}

function ApproveDialog({ name, studentName, facts, queryModule, approve, onClose }: DialogProps) {
  const t = useTranslations("fees");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(queryModule);
  const describeError = useChangedMessage();
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: approve,
    networkMode: "always",
    onSuccess: () => {
      invalidate();
      toast.success(t("grants.decision.approveDone", { name }));
    },
    close: onClose,
    onError: invalidate,
    describeError,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("grants.decision.approveTitle", { name })}
      description={t("grants.decision.approveIntro", { student: studentName })}
      confirmLabel={t("grants.decision.approve")}
      onConfirm={confirm}
      isPending={isPending}
      error={error ?? undefined}
    >
      <Facts facts={facts} />
    </ResponsiveAlertDialog>
  );
}

function RejectDialog({ name, facts, queryModule, reject, onClose }: DialogProps) {
  const t = useTranslations("fees");
  const describeError = useChangedMessage();
  return (
    <ReasonDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("grants.decision.rejectTitle", { name })}
      intro={t("grants.decision.rejectIntro")}
      reasonLabel={t("grants.decision.rejectReason")}
      reasonMax={DISCOUNT_REASON_MAX}
      submitLabel={t("grants.decision.reject")}
      doneMessage={t("grants.decision.rejectDone", { name })}
      queryModule={queryModule}
      action={reject}
      refreshOnRefusal
      describeError={describeError}
      knownFields={REJECT_ERROR_FIELDS}
      notice={<Facts facts={facts} />}
    />
  );
}
