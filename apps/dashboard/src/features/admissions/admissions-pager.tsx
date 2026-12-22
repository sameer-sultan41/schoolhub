"use client";

import { Pagination } from "@schoolhub/ui";

import { DASHBOARD_DATA_GRID_LABELS as LABELS } from "@/app/(app)/shell/data-grid-labels";

export interface AdmissionsPagerProps {
  /** 0-based, as `useDataGridUrlState` holds it. */
  pageIndex: number;
  pageCount: number;
  setPageIndex: (pageIndex: number) => void;
}

/** The page links under an admissions queue (interviews, decisions) that is not a grid. */
export function AdmissionsPager({ pageIndex, pageCount, setPageIndex }: AdmissionsPagerProps) {
  if (pageCount <= 1) return null;
  return (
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
  );
}
