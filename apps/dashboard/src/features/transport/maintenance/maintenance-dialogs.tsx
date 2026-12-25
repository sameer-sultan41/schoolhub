"use client";

import type { MaintenanceRecord } from "@/services";
import { CancelMaintenanceDialog } from "./cancel-maintenance-dialog";
import { CompleteMaintenanceDialog } from "./complete-maintenance-dialog";
import { CorrectOdometerDialog } from "./correct-odometer-dialog";
import { MaintenanceFormDialog } from "./maintenance-form-dialog";
import type { MaintenanceAction } from "./maintenance-row-actions";
import { StartMaintenanceDialog } from "./start-maintenance-dialog";

export interface MaintenanceDialogProps {
  onOpenChange: (open: boolean) => void;
  job: MaintenanceRecord;
}

/** The dialog of the action picked on a job, mounted only while open. */
export function MaintenanceActionDialog({
  action,
  ...props
}: MaintenanceDialogProps & { action: MaintenanceAction }) {
  switch (action) {
    case "edit":
      return <MaintenanceFormDialog open onOpenChange={props.onOpenChange} record={props.job} />;
    case "start":
      return <StartMaintenanceDialog {...props} />;
    case "complete":
      return <CompleteMaintenanceDialog {...props} />;
    case "cancel":
      return <CancelMaintenanceDialog {...props} />;
    case "correct":
      return <CorrectOdometerDialog {...props} />;
  }
}
