"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { LibraryBig } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { DeleteLibraryRecordDialog } from "@/features/library/shared/delete-library-record-dialog";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { usePagedList } from "@/hooks/use-paged-list";
import { useUrlParams } from "@/hooks/use-url-params";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import {
  Services,
  type BookCategoryRecord,
  type BookTitleQuery,
  type BookTitleRecord,
} from "@/services";
import {
  categoryOptions,
  categoryPaths,
} from "@/services/modules/library/categories/categories-helper";
import {
  COPIES_PAGE_URL_KEY,
  COPIES_STATUS_URL_KEY,
} from "@/services/modules/library/copies/copies-constant";
import {
  TITLE_DETAIL_URL_KEY,
  TITLES_ACTIONS_COLUMN_ID,
  TITLES_DEFAULT_SORTING,
  TITLES_RESOURCE,
  TITLES_SORT_FIELD,
  TITLES_SORTABLE_IDS,
  TITLES_URL_FILTERS,
} from "@/services/modules/library/titles/titles-constant";
import { availabilityToFlag } from "@/services/modules/library/titles/titles-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useTitleColumns } from "./title-columns";
import { TitleDetailSheet } from "./title-detail-sheet";
import { TitleFilters } from "./title-filters";
import { TitleFormDialog } from "./title-form-dialog";

const NO_CATEGORIES: BookCategoryRecord[] = [];

function toFilterQuery(filters: { category: string; availability: string }) {
  return {
    categoryId: filters.category || undefined,
    available: availabilityToFlag(filters.availability),
  };
}

/** The catalogue's titles, server paginated, sorted, searched and filtered, with the view state in
 * the URL; `?book=<id>` opens one title's detail sheet. Each dialog is mounted only while open. */
export function TitlesTable() {
  const t = useTranslations("library");
  const { searchParams, setParams } = useUrlParams();
  const [editTarget, setEditTarget] = useState<BookTitleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BookTitleRecord | null>(null);

  const { canUpdate, canDelete } = useBookPermissions();

  const { data: categories = NO_CATEGORIES, isPending: categoriesPending } = useBookCategories();
  const paths = useMemo(() => categoryPaths(categories), [categories]);
  const options = useMemo(() => categoryOptions(categories), [categories]);

  /** Opens a title's sheet, or closes it (`null`); either way its copies start from page 1. */
  const showDetail = useCallback(
    (id: string | null) => {
      setParams({
        [TITLE_DETAIL_URL_KEY]: id,
        [COPIES_PAGE_URL_KEY]: null,
        [COPIES_STATUS_URL_KEY]: null,
      });
    },
    [setParams],
  );
  const handleOpen = useCallback(
    (record: BookTitleRecord) => {
      showDetail(record.id);
    },
    [showDetail],
  );
  const handleEdit = useCallback((record: BookTitleRecord) => {
    setEditTarget(record);
  }, []);
  const handleDelete = useCallback((record: BookTitleRecord) => {
    setDeleteTarget(record);
  }, []);
  const columns = useTitleColumns({
    categoryPaths: paths,
    categoriesPending,
    canUpdate,
    canDelete,
    onOpen: handleOpen,
    onEdit: handleEdit,
    onDelete: handleDelete,
  });

  const list = usePagedList<BookTitleRecord, "category" | "availability", BookTitleQuery>({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: TITLES_RESOURCE,
    columns,
    urlFilters: TITLES_URL_FILTERS,
    sortField: TITLES_SORT_FIELD,
    sortableIds: TITLES_SORTABLE_IDS,
    defaultSorting: TITLES_DEFAULT_SORTING,
    actionsColumnId: TITLES_ACTIONS_COLUMN_ID,
    showActions: canUpdate || canDelete,
    toFilterQuery,
    fetchPage: Services.bookTitles.fetchTitlePage,
  });
  const hasActiveFilter =
    list.search !== "" || list.filters.category !== "" || list.filters.availability !== FILTER_ALL;
  const openId = searchParams.get(TITLE_DETAIL_URL_KEY);

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("catalogue.list.caption")}
        loadErrorMessage={t("catalogue.list.loadError")}
        filters={
          <TitleFilters
            searchInput={list.searchInput}
            onSearchInputChange={list.setSearchInput}
            category={list.filters.category}
            onCategoryChange={(category) => {
              list.setFilters({ category });
            }}
            categoryOptions={options}
            availability={list.filters.availability}
            onAvailabilityChange={(availability) => {
              list.setFilters({ availability });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={LibraryBig}
            title={t(hasActiveFilter ? "list.noMatches" : "catalogue.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "catalogue.list.emptyDescription",
            )}
          />
        }
      />
      {openId !== null && isUuid(openId) && (
        <TitleDetailSheet
          key={openId}
          titleId={openId}
          categoryPaths={paths}
          onOpenChange={(open) => {
            if (!open) showDetail(null);
          }}
        />
      )}
      {editTarget && (
        <TitleFormDialog
          record={editTarget}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
        />
      )}
      {deleteTarget && (
        <DeleteLibraryRecordDialog
          name={deleteTarget.title}
          description={t("catalogue.deleteDescription")}
          remove={() => Services.bookTitles.deleteTitle(deleteTarget.id)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
        />
      )}
    </>
  );
}
