"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

export interface ChoicesLoadErrorProps {
  message: string;
  onRetry: () => void;
}

/** Under a form's select whose choices could not be read, with a way to read them again. */
export function ChoicesLoadError({ message, onRetry }: ChoicesLoadErrorProps) {
  const tCommon = useTranslations("common");
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span>{message}</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {tCommon("retry")}
      </Button>
    </div>
  );
}
