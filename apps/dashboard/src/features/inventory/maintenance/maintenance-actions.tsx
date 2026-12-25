"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Check, Pencil, Play, Send, X } from "lucide-react";

import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { AssetMaintenanceRecord } from "@/services";
import {
  isMaintenanceActionAllowed,
  type MaintenanceAction,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-helper";
import { CompleteMaintenanceDialog } from "./complete-maintenance-dialog";
import { MaintenanceConfirmDialog } from "./maintenance-confirm-dialog";
import { MaintenanceFormDialog } from "./maintenance-form-dialog";

const ACTIONS = [
  { action: "edit", icon: Pencil, variant: "outline" },
  { action: "start", icon: Play, variant: "primary" },
  { action: "complete", icon: Check, variant: "primary" },
  { action: "postExpense", icon: Send, variant: "primary" },
  { action: "cancel", icon: X, variant: "outline" },
] as const;

/** A record's actions, shown to `inventory.maintenance.update` from a status that allows each. */
export function MaintenanceActions({ record }: { record: AssetMaintenanceRecord }) {
  const t = useTranslations("inventory.maintenance.actions");
  const { data: user } = useCurrentUser();
  const [dialog, setDialog] = useState<MaintenanceAction | null>(null);
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };

  if (!hasPermission(user, "inventory.maintenance.update")) return null;

  return (
    <>
      {ACTIONS.filter(({ action }) => isMaintenanceActionAllowed(action, record)).map(
        ({ action, icon: Icon, variant }) => (
          <Button
            key={action}
            variant={variant}
            onClick={() => {
              setDialog(action);
            }}
          >
            <Icon aria-hidden="true" />
            {t(action)}
          </Button>
        ),
      )}
      {dialog === "edit" && <MaintenanceFormDialog record={record} onOpenChange={onOpenChange} />}
      {dialog === "complete" && (
        <CompleteMaintenanceDialog record={record} onOpenChange={onOpenChange} />
      )}
      {(dialog === "start" || dialog === "cancel" || dialog === "postExpense") && (
        <MaintenanceConfirmDialog action={dialog} record={record} onOpenChange={onOpenChange} />
      )}
    </>
  );
}
