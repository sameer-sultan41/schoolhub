"use client";

import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Skeleton } from "@schoolhub/ui";
import { useTranslations } from "next-intl";

import { LoadErrorCard } from "@/components/load-error-card";

interface LibraryQueryProps<T> {
  query: UseQueryResult<T>;
  /** Shows the loading state even though the query has settled. */
  isLoading?: boolean;
  loadError: string;
  isEmpty: (data: T) => boolean;
  empty: ReactNode;
  children: (data: T) => ReactNode;
}

/** What a library section shows while its query loads, when it fails, when it is empty, and else
 * its rows. */
export function LibraryQuery<T>({
  query,
  isLoading = false,
  loadError,
  isEmpty,
  empty,
  children,
}: LibraryQueryProps<T>) {
  const tCommon = useTranslations("common");

  if (query.isPending || isLoading) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <LoadErrorCard
        message={loadError}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  return isEmpty(query.data) ? empty : children(query.data);
}
