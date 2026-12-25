"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Checkbox, cn, EmptyState, Pagination, Skeleton } from "@schoolhub/ui";
import { BookCopy, Plus } from "lucide-react";

import { DASHBOARD_DATA_GRID_LABELS as LABELS } from "@/app/(app)/shell/data-grid-labels";
import { FilterSelect } from "@/components/filter-select";
import { LoadErrorCard } from "@/components/load-error-card";
import { COPY_STATUS_LABEL_KEY } from "@/features/library/shared/copy-labels";
import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookCopyQuery, type BookCopyRecord } from "@/services";
import {
  COPIES_ORDERING,
  COPIES_PAGE_SIZE,
  COPIES_RESOURCE,
  COPY_STATUSES,
} from "@/services/modules/library/copies/copies-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { CopyFormDialog } from "./copy-form-dialog";
import { CopyLabelsBar } from "./copy-labels-bar";
import { CopyListItem } from "./copy-list-item";
import { useCopiesUrlState } from "./use-copies-url-state";
import type { CopyLabels } from "./use-copy-labels";

type OpenForm = { record?: BookCopyRecord };

export interface CopiesPanelProps {
  titleId: string;
  labels: CopyLabels;
}

/** A title's physical copies the viewer may see (their campuses and shared ones), with add and
 * edit. A copy is never deleted: one that leaves the library is marked withdrawn. */
export function CopiesPanel({ titleId, labels }: CopiesPanelProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const [openForm, setOpenForm] = useState<OpenForm | null>(null);
  const { status, setStatus, pageIndex, setPageIndex } = useCopiesUrlState();

  const { canCreate, canUpdate } = useBookPermissions();

  const pageQuery: BookCopyQuery = {
    bookTitleId: titleId,
    status,
    page: pageIndex + 1,
    pageSize: COPIES_PAGE_SIZE,
    ordering: COPIES_ORDERING,
  };
  const query = useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, COPIES_RESOURCE, { ...pageQuery }),
    queryFn: () => Services.bookCopies.fetchCopyPage(pageQuery),
    placeholderData: keepPreviousData,
  });
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta: query.data?.pagination,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex,
    setPageIndex,
  });

  const pageCopyIds = (query.data?.items ?? []).map((copy) => copy.id);

  function list() {
    if (query.isError && !isStalePage) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("copies.list.loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    if (!query.data) {
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-24 w-full" />
        </div>
      );
    }
    if (query.data.items.length === 0) {
      return (
        <EmptyState
          icon={BookCopy}
          title={t(status ? "copies.list.noMatches" : "copies.list.emptyTitle")}
          description={t(status ? "list.noMatchesDescription" : "copies.list.emptyDescription")}
        />
      );
    }
    return (
      <ul
        aria-label={t("copies.title")}
        className={cn("flex flex-col gap-3 transition-opacity", query.isFetching && "opacity-50")}
      >
        {query.data.items.map((copy) => (
          <CopyListItem
            key={copy.id}
            copy={copy}
            isPicked={labels.selected.has(copy.id)}
            onPickedChange={
              labels.canPrint
                ? (isPicked) => {
                    labels.setPicked([copy.id], isPicked);
                  }
                : undefined
            }
            onEdit={
              canUpdate
                ? () => {
                    setOpenForm({ record: copy });
                  }
                : undefined
            }
          />
        ))}
      </ul>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h3 className="text-base font-semibold text-foreground">{t("copies.title")}</h3>
        {canCreate && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setOpenForm({});
            }}
          >
            <Plus aria-hidden="true" />
            {t("copies.actions.create")}
          </Button>
        )}
      </div>
      <FilterSelect
        label={t("copies.filters.status")}
        allLabel={t("copies.filters.anyStatus")}
        value={status ?? ""}
        onChange={setStatus}
        options={COPY_STATUSES.map((value) => ({
          id: value,
          name: enumLabel(t, COPY_STATUS_LABEL_KEY, value),
        }))}
      />
      {labels.canPrint && <CopyLabelsBar labels={labels} />}
      {labels.canPrint && pageCopyIds.length > 0 && (
        <label className="flex items-center gap-2.5 text-sm text-foreground">
          <Checkbox
            checked={pageCopyIds.every((id) => labels.selected.has(id))}
            onCheckedChange={(checked) => {
              labels.setPicked(pageCopyIds, checked === true);
            }}
          />
          {t("labels.selectPage")}
        </label>
      )}
      {list()}
      {pageCount > 1 && (
        <Pagination
          page={pageIndex + 1}
          totalPages={pageCount}
          onPageChange={(page) => {
            setPageIndex(page - 1);
          }}
          label={LABELS.paginationNav}
          previousLabel={LABELS.previousPage}
          nextLabel={LABELS.nextPage}
          goToPageLabel={LABELS.goToPage}
          morePagesLabel={LABELS.morePages}
        />
      )}
      {openForm && (
        <CopyFormDialog
          titleId={titleId}
          record={openForm.record}
          onOpenChange={(open) => {
            if (!open) setOpenForm(null);
          }}
        />
      )}
    </section>
  );
}
