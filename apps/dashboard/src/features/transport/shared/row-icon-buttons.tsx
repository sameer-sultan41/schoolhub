"use client";

import { Button } from "@schoolhub/ui";
import type { LucideIcon } from "lucide-react";

export interface RowIconButton<TAction extends string> {
  id: TAction;
  /** Names the action and its row, for a screen reader and the tooltip. */
  label: string;
  icon: LucideIcon;
  variant: "primary" | "destructive";
  isShown: boolean;
}

export interface RowIconButtonsProps<TAction extends string> {
  buttons: readonly RowIconButton<TAction>[];
  onAction: (action: TAction) => void;
}

/** A row's actions as icon buttons, only those that still apply to it. */
export function RowIconButtons<TAction extends string>({
  buttons,
  onAction,
}: RowIconButtonsProps<TAction>) {
  return (
    <div className="flex items-center gap-1">
      {buttons
        .filter((button) => button.isShown)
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
              onAction(id);
            }}
          >
            <Icon className="size-4" aria-hidden="true" />
          </Button>
        ))}
    </div>
  );
}
