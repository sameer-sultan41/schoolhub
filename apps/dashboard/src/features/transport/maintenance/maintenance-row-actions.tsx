"use client";

import { Ban, CircleCheck, Gauge, Pencil, Play } from "lucide-react";
import { useTranslations } from "next-intl";

import { RowIconButtons, type RowIconButton } from "@/features/transport/shared/row-icon-buttons";
import type { MaintenanceRecord } from "@/services";
import { isOpenJob } from "@/services/modules/transport/maintenance/maintenance-helper";

export type MaintenanceAction = "edit" | "start" | "complete" | "cancel" | "correct";

export interface MaintenanceRowActionsProps {
  job: MaintenanceRecord;
  onAction: (action: MaintenanceAction, job: MaintenanceRecord) => void;
}

/** What can still be done to a job. Work never started can be completed: a repair is often written
 * up afterwards. */
export function MaintenanceRowActions({ job, onAction }: MaintenanceRowActionsProps) {
  const t = useTranslations("transport.maintenance.actions");
  const name = job.vehicle_registration_no;
  const isOpen = isOpenJob(job);
  const buttons: RowIconButton<MaintenanceAction>[] = [
    { id: "edit", label: t("edit", { name }), icon: Pencil, variant: "primary", isShown: isOpen },
    {
      id: "start",
      label: t("start", { name }),
      icon: Play,
      variant: "primary",
      isShown: job.status === "scheduled",
    },
    {
      id: "complete",
      label: t("complete", { name }),
      icon: CircleCheck,
      variant: "primary",
      isShown: isOpen,
    },
    {
      id: "correct",
      label: t("correct", { name }),
      icon: Gauge,
      variant: "primary",
      isShown: job.status === "completed",
    },
    {
      id: "cancel",
      label: t("cancel", { name }),
      icon: Ban,
      variant: "destructive",
      isShown: isOpen,
    },
  ];

  return (
    <RowIconButtons
      buttons={buttons}
      onAction={(action) => {
        onAction(action, job);
      }}
    />
  );
}
