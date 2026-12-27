"use client";

import type { ReactNode, Ref } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { ApiError } from "@/services";

export interface StaffRecordListProps<TRecord> {
  query: UseQueryResult<TRecord[]>;
  title: string;
  empty: string;
  addLabel: string;
  /** Omitted when the viewer may not add one. */
  onAdd?: () => void;
  /** Takes the focus when the button that opened a dialog is gone. */
  headingRef: Ref<HTMLHeadingElement>;
  children: (record: TRecord) => ReactNode;
}

/** The frame both record tabs share: heading, add button, and the loading, empty and error states.
 * A 404 means the server does not show this person's records to the viewer. */
export function StaffRecordList<TRecord>({
  query,
  title,
  empty,
  addLabel,
  onAdd,
  headingRef,
  children,
}: StaffRecordListProps<TRecord>) {
  const t = useTranslations("staff.records");

  if (query.error instanceof ApiError && query.error.isNotFound) {
    return <p className="text-sm text-muted-foreground">{t("notAvailable")}</p>;
  }
  if (query.isError && query.data === undefined) {
    return (
      <LoadErrorCard
        message={t("loadError")}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }

  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {onAdd && (
          <Button variant="outline" size="sm" onClick={onAdd}>
            <Plus aria-hidden="true" /> {addLabel}
          </Button>
        )}
      </div>
      {query.data === undefined ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-24 w-full" />
        </div>
      ) : query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">{query.data.map(children)}</ul>
      )}
    </section>
  );
}
