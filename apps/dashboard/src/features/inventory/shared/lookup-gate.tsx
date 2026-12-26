"use client";

import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import { LookupStandIn } from "./lookup-stand-in";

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
  /** Shown under a filter's picker, which has no description of its own. */
  note?: string;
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
  note,
  children,
}: LookupGateProps) {
  const { data: user } = useCurrentUser();

  if (query.data !== undefined) {
    if (note === undefined) return children;
    return (
      <div className="w-full space-y-1 sm:w-40">
        {children}
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
    );
  }
  return (
    <LookupStandIn
      label={label}
      reason={user && !canRead ? noAccess : undefined}
      loadError={loadError}
      query={query}
    />
  );
}
