"use client";

import { Button } from "@schoolhub/ui";
import { CalendarX2, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { AssignmentRecord } from "@/services";
import {
  canChangeRoute,
  canSetLastDay,
} from "@/services/modules/transport/assignments/assignments-helper";

export type RideAction = "change" | "end" | "delete";

export interface AssignmentRowActionsProps {
  ride: AssignmentRecord;
  today: string;
  /** The server assigns nothing in a closed session, but still ends and deletes its rides. */
  isSessionOpen: boolean;
  onAction: (action: RideAction, ride: AssignmentRecord) => void;
}

/** What can still be done to a ride. Each button names the student. */
export function AssignmentRowActions({
  ride,
  today,
  isSessionOpen,
  onAction,
}: AssignmentRowActionsProps) {
  const t = useTranslations("transport.assignments");
  const name = ride.student_name;
  const actions: {
    id: RideAction;
    label: string;
    icon: LucideIcon;
    variant: "primary" | "destructive";
    isShown: boolean;
  }[] = [
    {
      id: "change",
      label: t("changeRow", { name }),
      icon: Pencil,
      variant: "primary",
      isShown: isSessionOpen && canChangeRoute(ride),
    },
    {
      id: "end",
      label: t("endRow", { name }),
      icon: CalendarX2,
      variant: "primary",
      isShown: canSetLastDay(ride, today),
    },
    {
      id: "delete",
      label: t("deleteRow", { name }),
      icon: Trash2,
      variant: "destructive",
      isShown: true,
    },
  ];

  return (
    <div className="flex items-center gap-1">
      {actions
        .filter((action) => action.isShown)
        .map(({ id, label, icon: Icon, variant }) => (
          <Button
            key={id}
            variant={variant}
            appearance="light"
            mode="icon"
            shape="circle"
            size="sm"
            aria-label={label}
            title={label}
            onClick={() => {
              onAction(id, ride);
            }}
          >
            <Icon className="size-4" aria-hidden="true" />
          </Button>
        ))}
    </div>
  );
}
