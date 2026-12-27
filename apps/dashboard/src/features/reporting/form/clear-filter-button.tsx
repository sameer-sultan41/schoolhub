"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

export interface ClearFilterButtonProps {
  /** The filter's translated name. */
  label: string;
  /** Clears the filter and moves the focus on: this button goes away with the value. */
  onClear: () => void;
}

export function ClearFilterButton({ label, onClear }: ClearFilterButtonProps) {
  const t = useTranslations("reporting.form");
  return (
    <Button
      type="button"
      variant="ghost"
      mode="icon"
      size="sm"
      aria-label={t("clear", { filter: label })}
      onClick={onClear}
    >
      <X aria-hidden="true" />
    </Button>
  );
}
