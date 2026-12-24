"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { UseQueryResult } from "@tanstack/react-query";
import { Button, Skeleton } from "@schoolhub/ui";

import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";

export interface LookupGateProps {
  /** The picker's own label, shown over what stands in for it; a filter has none. */
  label?: string;
  /** Whether the viewer may read the list. */
  canRead: boolean;
  /** Said in place of the picker to a viewer who may not. */
  noAccess: string;
  /** Said when the list fails to load and the error names nothing more specific. */
  loadError: string;
  query: Pick<UseQueryResult, "data" | "isError" | "error" | "refetch">;
  /** The picker, once the list is there. */
  children: ReactNode;
}

/** A picker over a list the viewer may be refused: it, or a sentence saying why it is missing. */
export function LookupGate({
  label,
  canRead,
  noAccess,
  loadError,
  query,
  children,
}: LookupGateProps) {
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();

  if (query.data !== undefined) return children;

  let standIn: ReactNode = <Skeleton className="h-9 w-full" />;
  if (user && !canRead) {
    standIn = <p className="text-sm text-muted-foreground">{noAccess}</p>;
  } else if (query.isError) {
    standIn = (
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
      {standIn}
    </div>
  );
}
