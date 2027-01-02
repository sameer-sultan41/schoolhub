"use client";

import { useRef, useState } from "react";
import { ShieldOff } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useIsImpersonating } from "@/hooks/use-is-impersonating";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import type { StaffDetailRecord } from "@/services/modules/staff/staff-type";

/** Turns off two-step sign-in for a colleague who lost their phone and recovery codes. The API says
 * who may (`can_reset_mfa`, ADR-0085); a support session never may (ADR-0037). */
export function StaffMfaReset({ staff, name }: { staff: StaffDetailRecord; name: string }) {
  const t = useTranslations("staff.mfaReset");
  const isImpersonating = useIsImpersonating();
  const [isConfirming, setIsConfirming] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (!staff.can_reset_mfa || isImpersonating) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{t("hint")}</span>
      <Button
        ref={buttonRef}
        variant="outline"
        size="sm"
        aria-label={`${t("action")} — ${name}`}
        onClick={() => {
          setIsConfirming(true);
        }}
      >
        <ShieldOff aria-hidden="true" /> {t("action")}
      </Button>
      {isConfirming && (
        <ResetDialog
          staffId={staff.id}
          name={name}
          onClose={() => {
            setIsConfirming(false);
          }}
          onCloseFocus={() => {
            buttonRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function ResetDialog({
  staffId,
  name,
  onClose,
  onCloseFocus,
}: {
  staffId: string;
  name: string;
  onClose: () => void;
  onCloseFocus: () => void;
}) {
  const t = useTranslations("staff.mfaReset");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.detail("staff", "staff", staffId) });
  };
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.staff.resetStaffMfa(staffId),
    onSuccess: () => {
      toast.success(t("done", { name }));
      refresh();
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
    networkMode: "always",
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={() => {
        // A refusal can mean the record is stale; refreshing it earlier would take the message away.
        if (error) refresh();
        onClose();
      }}
      title={t("title", { name })}
      description={t("description")}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
      onCloseFocus={onCloseFocus}
    />
  );
}
