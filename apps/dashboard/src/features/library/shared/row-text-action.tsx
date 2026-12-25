"use client";

import { Button } from "@schoolhub/ui";

export interface RowTextActionProps {
  text: string;
  /** The accessible name: the text, then the row it acts on. */
  label: string;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** The id of the text that says why it is disabled. */
  describedBy?: string;
}

/** One of several actions on a table row, as words: icons alone would not tell them apart. */
export function RowTextAction({
  text,
  label,
  onClick,
  destructive = false,
  disabled,
  describedBy,
}: RowTextActionProps) {
  return (
    <Button
      variant={destructive ? "destructive" : "primary"}
      appearance="light"
      size="sm"
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onClick}
    >
      {text}
    </Button>
  );
}
