"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button, Skeleton } from "@schoolhub/ui";

import { resolveErrorMessage } from "@/lib/error-message";

export interface LookupStandInProps {
  /** The picker's own label; a filter has none. */
  label?: string;
  /** Why there is no picker, when the viewer cannot do anything about it here. */
  reason?: string;
  /** Said when the list fails to load and the error names nothing more specific. */
  loadError: string;
  query: Pick<UseQueryResult, "isError" | "error" | "refetch">;
}

/** What shows where a picker would be: why it is missing, a retry, or a skeleton while it loads. */
export function LookupStandIn({ label, reason, loadError, query }: LookupStandInProps) {
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");

  let content: ReactNode = <Skeleton className="h-9 w-full" />;
  if (reason !== undefined) {
    content = <p className="text-sm text-muted-foreground">{reason}</p>;
  } else if (query.isError) {
    content = (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">
          {resolveErrorMessage(query.error, tErrors, loadError)}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void query.refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className={label === undefined ? "w-full sm:w-40" : "space-y-2"}>
      {label !== undefined && <p className="text-sm font-medium text-foreground">{label}</p>}
      {content}
    </div>
  );
}
