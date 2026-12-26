"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { UseQueryResult } from "@tanstack/react-query";
import { isOffsetPagination, type Page } from "@schoolhub/types";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardToolbar,
  Skeleton,
} from "@schoolhub/ui";

import { resolveErrorMessage } from "@/lib/error-message";

export interface ChildListCardProps<T> {
  title: string;
  query: Pick<UseQueryResult<Page<T>>, "data" | "isError" | "error" | "refetch">;
  loadError: string;
  /** A sentence, or a whole empty state. */
  empty: ReactNode;
  /** A button beside the title. */
  action?: ReactNode;
  page: number;
  onPageChange: (page: number) => void;
  /** The rows. */
  children: (items: readonly T[]) => ReactNode;
}

/** A short list in a card (an asset's custody and repairs, a holder's items): its states, its rows
 * and a pager. */
export function ChildListCard<T>({
  title,
  query,
  loadError,
  empty,
  action,
  page,
  onPageChange,
  children,
}: ChildListCardProps<T>) {
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const pagination = query.data?.pagination;
  const pages = pagination && isOffsetPagination(pagination) ? pagination.total_pages : 1;

  // Data first: a failed refetch leaves the rows already shown.
  function body() {
    if (query.isError && !query.data) {
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {resolveErrorMessage(query.error, tErrors, loadError)}
          </p>
          <Button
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
    if (!query.data) {
      return (
        <div role="status">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-20 w-full" />
        </div>
      );
    }
    if (query.data.items.length === 0) {
      return typeof empty === "string" ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        empty
      );
    }
    return children(query.data.items);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action && <CardToolbar>{action}</CardToolbar>}
      </CardHeader>
      <CardContent className="space-y-3">
        {body()}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => {
                onPageChange(page - 1);
              }}
            >
              {tCommon("previous")}
            </Button>
            <span className="text-sm text-muted-foreground">
              {tCommon("pageOf", { page, pages })}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pages}
              onClick={() => {
                onPageChange(page + 1);
              }}
            >
              {tCommon("next")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
