import { useMemo } from "react";
import { useTranslations } from "next-intl";

import type { DataGridLabels } from "@schoolhub/ui";

// English for every grid that does not use `useDataGridLabels` yet (docs/deferred-work.md).
export const DASHBOARD_DATA_GRID_LABELS: DataGridLabels = {
  sortAscending: (column) => `Sort ${column} ascending`,
  sortDescending: (column) => `Sort ${column} descending`,
  pinToStart: "Pin to start",
  pinToEnd: "Pin to end",
  unpinColumn: (column) => `Unpin ${column}`,
  moveToStart: "Move to start",
  moveToEnd: "Move to end",
  dragToReorderColumn: "Drag to reorder column",
  dragToReorderRow: "Drag to reorder row",
  resizeColumn: (column) => `Resize ${column} column`,
  columnsMenuLabel: "Columns",
  columnsMenuTitle: "Toggle columns",
  rowsPerPage: "Rows per page",
  pageRangeSummary: ({ from, to, count }) => `${from}-${to} of ${count}`,
  previousPage: "Previous page",
  nextPage: "Next page",
  goToPage: (page) => `Go to page ${page}`,
  morePages: "More pages",
  paginationNav: "Pagination",
};

/** A `DataGrid`'s own words, in the page's language. */
export function useDataGridLabels(): DataGridLabels {
  const t = useTranslations("common");
  return useMemo(
    () => ({
      sortAscending: (column) => t("sortAscending", { column }),
      sortDescending: (column) => t("sortDescending", { column }),
      pinToStart: t("pinToStart"),
      pinToEnd: t("pinToEnd"),
      unpinColumn: (column) => t("unpinColumn", { column }),
      moveToStart: t("moveToStart"),
      moveToEnd: t("moveToEnd"),
      dragToReorderColumn: t("dragToReorderColumn"),
      dragToReorderRow: t("dragToReorderRow"),
      resizeColumn: (column) => t("resizeColumn", { column }),
      columnsMenuLabel: t("columns"),
      columnsMenuTitle: t("toggleColumns"),
      rowsPerPage: t("rowsPerPage"),
      pageRangeSummary: (range) => t("pageRange", range),
      previousPage: t("previousPage"),
      nextPage: t("nextPage"),
      goToPage: (page) => t("goToPage", { page }),
      morePages: t("morePages"),
      paginationNav: t("pagination"),
    }),
    [t],
  );
}
