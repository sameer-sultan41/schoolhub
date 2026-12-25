"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { FolderTree } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { CategoriesLoadError } from "@/features/library/shared/categories-load-error";
import { DeleteLibraryRecordDialog } from "@/features/library/shared/delete-library-record-dialog";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { usePagedList } from "@/hooks/use-paged-list";
import { Services, type BookCategoryQuery, type BookCategoryRecord } from "@/services";
import {
  CATEGORIES_ACTIONS_COLUMN_ID,
  CATEGORIES_DEFAULT_SORTING,
  CATEGORIES_RESOURCE,
  CATEGORIES_SORT_FIELD,
  CATEGORIES_SORTABLE_IDS,
  CATEGORIES_URL_FILTERS,
} from "@/services/modules/library/categories/categories-constant";
import {
  categoryOptions,
  categoryPaths,
} from "@/services/modules/library/categories/categories-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useCategoryColumns } from "./category-columns";
import { CategoryFormDialog } from "./category-form-dialog";

const NO_CATEGORIES: BookCategoryRecord[] = [];

function toFilterQuery(filters: { parent: string }) {
  return { parentId: filters.parent || undefined };
}

/** The book categories, server paginated, sorted and searched, with the view state in the URL.
 * Each dialog is mounted only while open. */
export function CategoriesTable() {
  const t = useTranslations("library");
  const [editTarget, setEditTarget] = useState<BookCategoryRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BookCategoryRecord | null>(null);

  const { canUpdate, canDelete } = useBookPermissions();

  const { data: allCategories = NO_CATEGORIES, isPending: pathsPending } = useBookCategories();
  const paths = useMemo(() => categoryPaths(allCategories), [allCategories]);
  const parentOptions = useMemo(() => categoryOptions(allCategories), [allCategories]);

  const handleEdit = useCallback((record: BookCategoryRecord) => {
    setEditTarget(record);
  }, []);
  const handleDelete = useCallback((record: BookCategoryRecord) => {
    setDeleteTarget(record);
  }, []);
  const columns = useCategoryColumns({
    paths,
    pathsPending,
    canUpdate,
    canDelete,
    onEdit: handleEdit,
    onDelete: handleDelete,
  });

  const list = usePagedList<BookCategoryRecord, "parent", BookCategoryQuery>({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: CATEGORIES_RESOURCE,
    columns,
    urlFilters: CATEGORIES_URL_FILTERS,
    sortField: CATEGORIES_SORT_FIELD,
    sortableIds: CATEGORIES_SORTABLE_IDS,
    defaultSorting: CATEGORIES_DEFAULT_SORTING,
    actionsColumnId: CATEGORIES_ACTIONS_COLUMN_ID,
    showActions: canUpdate || canDelete,
    toFilterQuery,
    fetchPage: Services.bookCategories.fetchCategoryPage,
  });
  const hasActiveFilter = list.search !== "" || list.filters.parent !== "";

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("categories.list.caption")}
        loadErrorMessage={t("categories.list.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("filters.search")}
              placeholder={t("categories.list.searchPlaceholder")}
              clearLabel={t("filters.clearSearch")}
            />
            <FilterSelect
              label={t("categories.filters.parent")}
              allLabel={t("categories.filters.anyParent")}
              value={list.filters.parent}
              onChange={(parent) => {
                list.setFilters({ parent });
              }}
              options={parentOptions}
            />
            <CategoriesLoadError message={t("categories.parentsLoadError")} />
          </>
        }
        emptyState={
          <EmptyState
            icon={FolderTree}
            title={t(hasActiveFilter ? "list.noMatches" : "categories.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "categories.list.emptyDescription",
            )}
          />
        }
      />
      {editTarget && (
        <CategoryFormDialog
          record={editTarget}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
        />
      )}
      {deleteTarget && (
        <DeleteLibraryRecordDialog
          name={deleteTarget.name}
          description={t("categories.deleteDescription")}
          remove={() => Services.bookCategories.deleteCategory(deleteTarget.id)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
        />
      )}
    </>
  );
}
