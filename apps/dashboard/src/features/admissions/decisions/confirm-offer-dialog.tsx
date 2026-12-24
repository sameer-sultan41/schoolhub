"use client";

import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useAdmissionsAction } from "@/features/admissions/use-admissions-action";
import { Services } from "@/services";
import { OFFER_ALREADY_CONFIRMED_CODE } from "@/services/modules/admissions/decisions/decisions-constant";
import { treatAsDone } from "@/services/modules/admissions/decisions/decisions-helper";

export interface ConfirmOfferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decisionId: string;
}

/** Records that the family accepted the offer. Mounted only while open. */
export function ConfirmOfferDialog({ open, onOpenChange, decisionId }: ConfirmOfferDialogProps) {
  const t = useTranslations("admissions.decisions.confirmOffer");
  const { error, isPending, confirm } = useAdmissionsAction({
    run: () =>
      treatAsDone(
        Services.admissionDecisions.confirmOffer(decisionId),
        OFFER_ALREADY_CONFIRMED_CODE,
      ),
    successMessage: t("done"),
    onDone: () => {
      onOpenChange(false);
    },
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      confirmLabel={t("confirm")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
