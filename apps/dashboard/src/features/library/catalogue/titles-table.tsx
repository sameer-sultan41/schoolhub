"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Tabs, TabsList, TabsTrigger } from "@schoolhub/ui";
import { LibraryBig } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { CategoriesLoadError } from "@/features/library/shared/categories-load-error";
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
import { AskPanel } from "./ask-panel";
import { CopyLabelsBar } from "./copy-labels-bar";
import { useTitleColumns } from "./title-columns";
import { TitleDetailSheet } from "./title-detail-sheet";
import { TitleExportButtons } from "./title-export-buttons";
import { TitleFilters } from "./title-filters";
import { TitleFormDialog } from "./title-form-dialog";
import { useCopyLabels } from "./use-copy-labels";

const NO_CATEGORIES: BookCategoryRecord[] = [];
const NO_IDS: ReadonlySet<string> = new Set();

/** Browse the list, or ask the AI search a question. */
type CatalogueMode = "browse" | "ask";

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

  const [mode, setMode] = useState<CatalogueMode>("browse");
  const [removedIds, setRemovedIds] = useState(NO_IDS);

  const { canUpdate, canDelete, canExport, canAsk } = useBookPermissions();
  const isAsking = canAsk && mode === "ask";
  const labels = useCopyLabels();

  const { data: categories = NO_CATEGORIES, isPending: categoriesPending } = useBookCategories();
  const paths = useMemo(() => categoryPaths(categories), [categories]);
  const options = useMemo(() => categoryOptions(categories), [categories]);

  function markRemoved(id: string) {
    setRemovedIds((current) => new Set(current).add(id));
  }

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
    <div className="space-y-5">
      {(canAsk || canExport) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {canAsk && (
            <Tabs
              value={mode}
              onValueChange={(next) => {
                setMode(next === "ask" ? "ask" : "browse");
              }}
            >
              <TabsList variant="line" aria-label={t("ask.modes.label")}>
                <TabsTrigger value="browse">{t("ask.modes.browse")}</TabsTrigger>
                <TabsTrigger value="ask">{t("ask.modes.ask")}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {canExport && (
            // Hidden, not unmounted: an export that is running still downloads.
            <div hidden={isAsking}>
              <TitleExportButtons
                filters={{ search: list.search || undefined, ...toFilterQuery(list.filters) }}
              />
            </div>
          )}
        </div>
      )}
      {labels.canPrint && <CopyLabelsBar labels={labels} />}
      {isAsking && <CategoriesLoadError message={t("categories.optionsLoadError")} />}
      {canAsk && (
        // Hidden, not unmounted: going back to the list and returning keeps the answer.
        <div hidden={!isAsking}>
          <AskPanel categoryPaths={paths} removedIds={removedIds} onOpen={showDetail} />
        </div>
      )}
      {!isAsking && (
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
      )}
      {openId !== null && isUuid(openId) && (
        <TitleDetailSheet
          key={openId}
          titleId={openId}
          categoryPaths={paths}
          labels={labels}
          onOpenChange={(open) => {
            if (!open) showDetail(null);
          }}
          onMerged={(kept) => {
            markRemoved(openId);
            showDetail(kept.id);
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
          remove={async () => {
            await Services.bookTitles.deleteTitle(deleteTarget.id);
            markRemoved(deleteTarget.id);
          }}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
        />
      )}
    </div>
  );
}
