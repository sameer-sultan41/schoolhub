"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@schoolhub/ui";
import { EllipsisVertical } from "lucide-react";

export interface RowMenuProps<TAction extends string> {
  /** The button's accessible name, naming the row. */
  label: string;
  actions: readonly TAction[];
  actionLabel: (action: TAction) => string;
  onAction: (action: TAction) => void;
}

/** A row's menu of the actions allowed on it, or nothing when there are none. */
export function RowMenu<TAction extends string>({
  label,
  actions,
  actionLabel,
  onAction,
}: RowMenuProps<TAction>) {
  if (actions.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" mode="icon" size="sm" aria-label={label}>
          <EllipsisVertical className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action}
            onSelect={() => {
              onAction(action);
            }}
          >
            {actionLabel(action)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
