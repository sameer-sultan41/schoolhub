"use client";

import type { LucideIcon } from "lucide-react";
import { Button } from "@schoolhub/ui";

export interface RowIconButtonProps {
  /** Names the row it acts on ("Edit Admissions 2027"), so a screen-reader user tabbing down a
   * table hears which record it is for; also the hover title. */
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}

/** One icon action of an admissions table row. */
export function RowIconButton({ label, icon: Icon, onClick }: RowIconButtonProps) {
  return (
    <Button
      variant="primary"
      appearance="light"
      mode="icon"
      shape="circle"
      size="sm"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="size-4" aria-hidden="true" />
    </Button>
  );
}
